import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { hashPassword } from "../src/passwords.js";
import { MemorySessionStore } from "../src/sessions.js";
import type { AdminUser, UserRepo } from "../src/users.js";

const config = loadConfig({ NODE_ENV: "test", MONGODB_URI: "unused", LOGIN_RATE_LIMIT: "1000" });
let app: Awaited<ReturnType<typeof buildApp>>;
let users: UserRepo;

beforeAll(async () => {
  const admin: AdminUser = { id: "a1", loginId: "owner", passwordHash: await hashPassword("correct horse battery") };
  users = {
    findByLoginId: async (id) => (id.trim().toLowerCase() === admin.loginId ? admin : null),
    findById: async (id) => (id === admin.id ? admin : null),
  };
  app = await buildApp(config, { users, sessions: new MemorySessionStore() });
});
afterAll(() => app.close());

const login = (payload: object, headers: Record<string, string> = {}) =>
  app.inject({ method: "POST", url: "/api/auth/login", payload, headers });
const good = { id: "Owner", password: "correct horse battery" };

describe("auth", () => {
  it("rejects protected routes and /me without a session", async () => {
    expect((await app.inject("/api/accounts")).statusCode).toBe(401);
    expect((await app.inject("/api/auth/me")).statusCode).toBe(401);
  });

  it("validates input", async () => {
    expect((await login({ id: "", password: "x" })).statusCode).toBe(400);
    expect((await login({ id: "owner" })).statusCode).toBe(400);
    expect((await login({ id: { $ne: "" }, password: { $ne: "" } })).statusCode).toBe(400);
  });

  it("gives the same error for wrong password and unknown id", async () => {
    const a = await login({ id: "owner", password: "wrong" });
    const b = await login({ id: "nobody", password: "wrong" });
    expect([a.statusCode, b.statusCode]).toEqual([401, 401]);
    expect(a.body).toBe(b.body);
  });

  it("logs in with a session cookie, serves /me, and logs out", async () => {
    const res = await login(good);
    expect(res.statusCode).toBe(200);
    const c = res.cookies[0]!;
    expect(c.httpOnly).toBe(true);
    expect(c.sameSite).toBe("Lax");
    expect(c.maxAge).toBeUndefined(); // browser-session cookie without "remember"
    const cookies = { [c.name]: c.value };

    expect((await app.inject({ url: "/api/auth/me", cookies })).json()).toEqual({ loginId: "owner" });

    const out = await app.inject({ method: "POST", url: "/api/auth/logout", cookies });
    expect(out.statusCode).toBe(200);
    expect(out.cookies[0]!.value).toBe("");
    expect((await app.inject({ url: "/api/auth/me", cookies })).statusCode).toBe(401);
  });

  it("remember me issues a persistent cookie", async () => {
    const c = (await login({ ...good, remember: true })).cookies[0]!;
    expect(c.maxAge).toBe(config.REMEMBER_TTL_DAYS * 86400);
  });

  it("blocks cross-origin state-changing requests", async () => {
    expect((await login(good, { origin: "https://evil.example" })).statusCode).toBe(403);
  });

  it("has no registration route", async () => {
    for (const url of ["/api/auth/register", "/api/auth/signup", "/api/register"]) {
      expect((await app.inject({ method: "POST", url, payload: good })).statusCode).toBe(404);
    }
  });

  it("rate limits login attempts at the default limit", async () => {
    const limited = await buildApp(loadConfig({ NODE_ENV: "test", MONGODB_URI: "unused" }), { users, sessions: new MemorySessionStore() });
    const codes: number[] = [];
    for (let i = 0; i < 7; i++) {
      codes.push((await limited.inject({ method: "POST", url: "/api/auth/login", payload: { id: "owner", password: "wrong" } })).statusCode);
    }
    await limited.close();
    expect(codes).toEqual([401, 401, 401, 401, 401, 429, 429]);
  });

  describe("login network allowlist", () => {
    const build = () =>
      buildApp(loadConfig({ NODE_ENV: "test", MONGODB_URI: "unused", LOGIN_RATE_LIMIT: "1000", LOGIN_ALLOWED_IPS: "127.0.0.1,::1,192.168.138.0/24" }), { users, sessions: new MemorySessionStore() });
    const signIn = (a: typeof app, remoteAddress: string) =>
      a.inject({ method: "POST", url: "/api/auth/login", payload: good, remoteAddress });

    it("allows the correct password from listed addresses and CIDR ranges", async () => {
      const allowed = await build();
      try {
        expect((await signIn(allowed, "127.0.0.1")).statusCode).toBe(200);
        expect((await signIn(allowed, "::1")).statusCode).toBe(200);
        expect((await signIn(allowed, "192.168.138.77")).statusCode).toBe(200);
        expect((await signIn(allowed, "::ffff:192.168.138.77")).statusCode).toBe(200);
      } finally {
        await allowed.close();
      }
    });

    it("refuses sign-in from unlisted networks, even with the correct password", async () => {
      const allowed = await build();
      try {
        const res = await signIn(allowed, "203.0.113.50");
        expect(res.statusCode).toBe(403);
        expect(res.cookies).toHaveLength(0);
        expect((await signIn(allowed, "192.168.139.1")).statusCode).toBe(403);
        expect((await signIn(allowed, "::ffff:203.0.113.50")).statusCode).toBe(403);
      } finally {
        await allowed.close();
      }
    });

    it("rejects malformed allowlist entries at startup", async () => {
      await expect(
        buildApp(loadConfig({ NODE_ENV: "test", MONGODB_URI: "unused", LOGIN_ALLOWED_IPS: "not-an-ip" }), { users, sessions: new MemorySessionStore() }),
      ).rejects.toThrow("Invalid LOGIN_ALLOWED_IPS entry");
    });
  });

  describe("per-client login rate limiting", () => {
    const attempt = (a: { app: typeof app; ip: string; xff?: string }) =>
      a.app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { id: "owner", password: "wrong" },
        remoteAddress: a.ip,
        headers: a.xff ? { "x-forwarded-for": a.xff } : {},
      });

    const build = (env: Record<string, string>) =>
      buildApp(loadConfig({ NODE_ENV: "test", MONGODB_URI: "unused", LOGIN_RATE_LIMIT: "2", ...env }), { users, sessions: new MemorySessionStore() });

    it("limits each client separately when the proxy is trusted", async () => {
      const trusted = await build({ TRUST_PROXY: "10.0.0.1" });
      try {
        const codesA: number[] = [];
        for (let i = 0; i < 3; i++) {
          codesA.push((await attempt({ app: trusted, ip: "10.0.0.1", xff: "203.0.113.5" })).statusCode);
        }
        expect(codesA).toEqual([401, 401, 429]);
        // A different client behind the same proxy still gets attempts.
        expect((await attempt({ app: trusted, ip: "10.0.0.1", xff: "198.51.100.9" })).statusCode).toBe(401);
      } finally {
        await trusted.close();
      }
    });

    it("ignores X-Forwarded-For from untrusted sockets", async () => {
      const untrusted = await build({ TRUST_PROXY: "10.0.0.1" });
      try {
        // Rotating a forged header from a different socket must not escape the socket's own bucket.
        const codes: number[] = [];
        for (const xff of ["1.1.1.1", "2.2.2.2", "3.3.3.3"]) {
          codes.push((await attempt({ app: untrusted, ip: "192.0.2.7", xff })).statusCode);
        }
        expect(codes).toEqual([401, 401, 429]);
      } finally {
        await untrusted.close();
      }
    });

    it("ignores X-Forwarded-For when no proxy is configured", async () => {
      const direct = await build({});
      try {
        const codes: number[] = [];
        for (const xff of ["1.1.1.1", "2.2.2.2", "3.3.3.3"]) {
          codes.push((await attempt({ app: direct, ip: "192.0.2.7", xff })).statusCode);
        }
        expect(codes).toEqual([401, 401, 429]);
      } finally {
        await direct.close();
      }
    });
  });
});
