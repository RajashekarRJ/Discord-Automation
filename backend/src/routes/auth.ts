import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Config } from "../config.js";
import { cookieName, cookieOptions } from "../cookies.js";
import { createIpAllowlist } from "../ip-allowlist.js";
import { verifyPassword } from "../passwords.js";

const body = z.object({
  id: z.string().trim().min(1).max(200),
  password: z.string().min(1).max(500),
  remember: z.boolean().optional().default(false),
});

const INVALID = { ok: false, error: "Invalid ID or password." };

export async function authRoutes(app: FastifyInstance, opts: { config: Config }) {
  const { config } = opts;
  const name = cookieName(config);
  const isAllowed = createIpAllowlist(config.LOGIN_ALLOWED_IPS);

  app.post("/login", { config: { rateLimit: { max: config.LOGIN_RATE_LIMIT, timeWindow: "1 minute" } } }, async (req, reply) => {
    if (!isAllowed(req.ip)) return reply.code(403).send({ ok: false, error: "Sign-in is not allowed from this network." });

    const parsed = body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ ok: false, error: "Enter your ID and password." });
    const { id, password, remember } = parsed.data;

    const user = await app.users.findByLoginId(id);
    if (!(await verifyPassword(user?.passwordHash, password)) || !user) return reply.code(401).send(INVALID);

    // Always issue a fresh token (prevents session fixation) and retire any previous one.
    const old = req.cookies[name];
    if (old) await app.sessions.destroy(old);

    const ttl = remember ? config.REMEMBER_TTL_DAYS * 86400 : config.SESSION_TTL_HOURS * 3600;
    const token = await app.sessions.create({ userId: user.id, remember, agent: (req.headers["user-agent"] ?? "Browser session").slice(0, 250) }, ttl);
    // Without "remember" the cookie is a browser-session cookie; with it, it persists for the TTL.
    reply.setCookie(name, token, cookieOptions(config, remember ? ttl : undefined));
    return { ok: true };
  });

  app.get("/me", { preHandler: app.requireUser }, async (req) => ({ loginId: req.user!.loginId }));
  app.get("/sessions", { preHandler: app.requireUser }, async (request, reply) => {
    if (!app.sessions.list) return reply.code(503).send({ error: "Session listing is unavailable." });
    return { data: await app.sessions.list(request.user!.id, request.cookies[name]!), demo: false };
  });
  app.post<{ Params: { id: string } }>("/sessions/:id/revoke", { preHandler: app.requireUser }, async (request, reply) => {
    if (!/^[a-f\d]{64}$/.test(request.params.id)) return reply.code(400).send({ error: "Choose a valid session." });
    if (!app.sessions.revoke) return reply.code(503).send({ error: "Session revocation is unavailable." });
    return { data: { removed: await app.sessions.revoke(request.user!.id, request.params.id) }, demo: false };
  });

  app.post("/logout", async (req, reply) => {
    const token = req.cookies[name];
    if (token) await app.sessions.destroy(token);
    reply.clearCookie(name, cookieOptions(config));
    return { ok: true };
  });
}
