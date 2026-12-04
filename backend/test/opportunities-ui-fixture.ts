// Browser-only fixture. No MongoDB, Discord or external AI calls. Never run on production ports.
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import { loadConfig } from "../src/config.js";
import { authRoutes } from "../src/routes/auth.js";
import { MemorySessionStore } from "../src/sessions.js";
import { hashPassword } from "../src/passwords.js";
import { cookieName } from "../src/cookies.js";
import { classifyOpportunity } from "../src/opportunity-rules.js";
import { workspaceDefaults } from "../src/workspace-settings.js";
const config = loadConfig({ NODE_ENV: "test", MONGODB_URI: "mongodb://127.0.0.1/unused", PORT: "4100", WEB_ORIGIN: "http://localhost:3200", LOGIN_ALLOWED_IPS: "", TRUST_PROXY: "" });
const app = Fastify(), sessions = new MemorySessionStore();
const user = { id: "ui-fixture", loginId: "opportunity-test", passwordHash: await hashPassword("opportunity-test-password") };
app.decorate("users", { findById: async (id: string) => id === user.id ? user : null, findByLoginId: async (id: string) => id === user.loginId ? user : null });
app.decorate("sessions", sessions);
app.decorate("requireUser", async (request, reply) => {
  const token = request.cookies[cookieName(config)];
  if (!token || !await sessions.get(token)) return reply.code(401).send({ error: "Not signed in." });
  request.user = user;
});
await app.register(cors, { origin: config.WEB_ORIGIN, credentials: true });
await app.register(cookie); await app.register(rateLimit, { global: false });
await app.register(authRoutes, { prefix: "/api/auth", config });
const server = { id: "100000000000000000000001", name: "Browser QA community", providerGuildId: "10001" };
const originals = [
  { name: "React dashboard contract", body: "Hiring a React developer to build our customer dashboard. Budget $1200. Please send your portfolio.", age: 1, source: "retained" },
  { name: "Subscription product partner", body: "Looking for a developer partner to build our SaaS startup. Revenue share: 30% of profits. Subscription-based product for small businesses.", age: 240, source: "forum" },
  { name: "Archived dashboard contract", body: "Hiring a Python developer to build a paid dashboard project. Budget $2400. This original post was published ten days ago.", age: 241, source: "forum" },
  { name: "Paid bot development services", body: "For hire: I build Discord bots. My rates start at $40/hr. Python and TypeScript projects available.", age: 300, source: "forum" },
].map((entry, index) => {
  const time = new Date(Date.now() - entry.age * 3600000).toISOString(), id = String(100000000000000000n + BigInt(index));
  const channelId = `20000000000000000000000${index}`, match = classifyOpportunity(entry.body, entry.name)!;
  const message = { id, providerMessageId: id, channelId, author: "Project Owner", authorId: "123456789012345678", username: "project_owner", avatarUrl: "https://cdn.discordapp.com/embed/avatars/0.png", text: entry.body, time, embeds: [], attachments: [], mentions: [], contentVersion: 1, messageType: 0 };
  return { id: `message:${id}`, ...match, source: entry.source, sortAt: time, server, channel: { id: channelId, name: entry.name }, message, url: `/channels?server=${server.id}&channel=${channelId}`, discordUrl: `https://discord.com/channels/10001/${id}/${id}` };
});
const clients = new Set<import("node:http").ServerResponse>();
const detailRequests: string[] = [];
await app.register(async api => {
  api.addHook("preHandler", api.requireUser);
  api.get("/servers", async () => ({ data: [{ ...server, channels: 10, members: "10", status: "active", accountIds: [], accounts: [] }], demo: false }));
  api.get("/settings", async () => ({ data: workspaceDefaults(config), revision: 1, demo: false }));
  api.get("/notifications", async () => ({ data: [], unread: 0, nextCursor: null, demo: false }));
  api.get("/opportunities", async request => {
    const { kind, q = "", serverId } = request.query as { kind?: string; q?: string; serverId?: string };
    const data = originals.filter(row => (!kind || kind === "all" || row.kind === kind) && (!serverId || row.server.id === serverId) && `${row.title}\n${row.compensation}\n${row.message.text}`.toLowerCase().includes(q.toLowerCase()))
      .map(row => row.source === "forum" && row.title === "Paid bot development services" ? { ...row, contentCached: false, evidence: [], message: { ...row.message, text: "" } }
        : { ...row, contentCached: true, contentExpiresAt: new Date(Date.now() + 86400000).toISOString() });
    return { data, demo: false, pagination: { hasMore: false, nextCursor: null, windowStartAt: new Date(Date.now() - 86400000).toISOString(), windowEndAt: new Date().toISOString() }, discovery: { running: true, complete: false, forumsTotal: 81, forumsCompleted: 12, postsChecked: 320, failedForums: 1, limitedForums: 0 } };
  });
  api.post("/opportunities/refresh", async () => ({ ok: true }));
  api.get<{ Params: { channelId: string; messageId: string } }>("/opportunities/forum/:channelId/:messageId", async (request, reply) => {
    detailRequests.push(request.params.messageId);
    console.log(JSON.stringify({ detailRequests }));
    const original = originals.find(row => row.channel.id === request.params.channelId && row.message.providerMessageId === request.params.messageId);
    if (!original) return reply.code(404).send({ error: "Original not found." });
    return { data: { ...original, contentCached: true, contentExpiresAt: new Date(Date.now() + 86400000).toISOString() }, demo: false };
  });
  api.get("/live", async (request, reply) => {
    reply.hijack(); reply.raw.writeHead(200, { "Content-Type": "text/event-stream", "Access-Control-Allow-Origin": config.WEB_ORIGIN, "Access-Control-Allow-Credentials": "true", "Cache-Control": "no-store" });
    reply.raw.write('event: ready\ndata: {}\n\n'); clients.add(reply.raw); request.raw.on("close", () => clients.delete(reply.raw));
  });
}, { prefix: "/api" });
await app.listen({ port: 4100, host: "127.0.0.1" });
console.log("Browser-only fixture ready on 4100 (no external connections).");
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => { for (const client of clients) client.end(); void app.close().then(() => process.exit(0)); });
