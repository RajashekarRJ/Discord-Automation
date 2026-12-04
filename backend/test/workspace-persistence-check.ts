// Disposable MongoDB + authenticated HTTP. All messages and AI responses are synthetic.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { Account, Channel, Draft, IndexedMessage, Server, SignalReview } from "../src/models/domain.js";
import { WorkspacePreference } from "../src/workspace-settings.js";
import { readableScope } from "../src/insights.js";
import { createMongoLookup } from "../src/mongo-lookup.js";
import { MemorySessionStore } from "../src/sessions.js";
import { cookieName } from "../src/cookies.js";
import { hashPassword } from "../src/passwords.js";
import type { ScanService } from "../src/scan-service.js";

const database = `orbitsentry_workspace_${randomUUID().replaceAll("-", "").slice(0, 14)}`;
const config = loadConfig({ ...process.env, NODE_ENV: "test", PORT: "4100", WEB_ORIGIN: "http://localhost:3200,http://127.0.0.1:3200", OPENROUTER_API_KEY: "synthetic-test-key", OPENROUTER_MODEL: "synthetic-model", LOGIN_ALLOWED_IPS: "", LOGIN_RATE_LIMIT: "1000" });
const sessions = new MemorySessionStore();
let app: Awaited<ReturnType<typeof buildApp>> | undefined;
let serving = false, aiCalls = 0; let runtime = { automatic: true, intervalSeconds: 60, accountConcurrency: 8 };
const scans: ScanService = { enqueue: async () => { throw new Error("Fixture never scans Discord"); }, list: async () => [], control: async () => { throw new Error("Fixture has no jobs"); }, cancelAccount: async () => {}, startWorker: () => {}, close: async () => {}, configure: value => { runtime = value; }, runtime: () => ({ workerLimit: runtime.accountConcurrency, intervalSeconds: runtime.intervalSeconds }) };
try {
  await mongoose.connect(config.MONGODB_URI, { dbName: database, maxPoolSize: 3, autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 15000, ...(config.MONGODB_DNS_FALLBACK ? { lookup: createMongoLookup() } : {}) });
  await SignalReview.createIndexes();
  const actors = await Account.insertMany(["Workspace Test A", "Workspace Test B"].map(alias => ({ alias, identifier: alias.toLowerCase().replaceAll(" ", "."), status: "online", autoScanEnabled: false })));
  const servers = await Server.insertMany(actors.map(actor => ({ accountId: actor._id, providerGuildId: "10001", name: "Shared Workspace Community", active: true })));
  const channels = await Channel.insertMany(servers.map(server => ({ serverId: server._id, providerChannelId: "20001", name: "general", channelType: 0 })));
  const denied = await Channel.create({ serverId: servers[0]._id, providerChannelId: "20002", name: "private-room", channelType: 0, restricted: true });
  await Channel.create({ serverId: servers[0]._id, providerChannelId: "20003", name: "private-forum", channelType: 15, restricted: true });
  const deniedChild = await Channel.create({ serverId: servers[0]._id, providerChannelId: "20004", parentProviderChannelId: "20003", name: "private-post", channelType: 11 });
  await Channel.create({ serverId: servers[0]._id, providerChannelId: "20005", name: "projects", channelType: 15 });
  await Channel.insertMany(Array.from({ length: 2000 }, (_, index) => ({ serverId: servers[0]._id, providerChannelId: String(22000 + index), name: `empty-mapped-${index}`, channelType: 0 })));
  const now = Date.now();
  const rows = [
    { providerMessageId: "100", authorId: "30001", author: "ReactHelper", text: "We are hiring a React developer for a paid community project. Can you help?" },
    { providerMessageId: "101", authorId: "30002", author: "CredentialRequest", text: "Please send me your seed phrase to verify your wallet." },
    { providerMessageId: "102", authorId: "30003", author: "SafetyGuide", text: "Never share your seed phrase. Do not enter your password." },
    ...Array.from({ length: 4 }, (_, index) => ({ providerMessageId: String(103 + index), authorId: "30004", author: "RepeatedNotice", text: "Community project update: the build is ready for a design review." })),
  ];
  await IndexedMessage.insertMany(rows.map((row, index) => ({ ...row, channelId: channels[0]._id, sentAt: new Date(now - (index + 1) * 60000) })));
  await IndexedMessage.create({ ...rows[0], channelId: channels[1]._id, sentAt: new Date(now - 60000) });
  await IndexedMessage.insertMany([{ ...rows[1], providerMessageId: "900", text: "hidden-sentinel", channelId: denied._id, sentAt: new Date(now - 60000) }, { ...rows[1], providerMessageId: "901", text: "hidden-sentinel child", channelId: deniedChild._id, sentAt: new Date(now - 60000) }, { ...rows[1], providerMessageId: "902", text: "expired-sentinel", channelId: channels[0]._id, sentAt: new Date(now - 25 * 3600000) }]);
  const passwordHash = await hashPassword("workspace-test-password");
  const users = { findByLoginId: async (login: string) => login === "workspace-test" ? { id: "admin", loginId: "workspace-test", passwordHash } : null,
    findById: async (id: string) => ["admin", "other"].includes(id) ? { id, loginId: id, passwordHash } : null };
  const makeApp = async () => {
    const built = await buildApp(config, { users, sessions, scans, enableScanWorker: true, enableChannelHistory: false, verifySession: async () => { throw new Error("No Discord imports in this fixture"); }, aiTransport: async (_url, init) => {
    aiCalls++; assert.equal((init?.headers as Record<string, string>).Authorization, "Bearer synthetic-test-key");
    return new Response(JSON.stringify({ choices: [{ message: { content: "Thanks for sharing the React role. Could you share the project scope and timeline?" } }] }));
    } });
    if (process.argv.includes("--serve")) built.post("/__test/cleanup", { preHandler: built.requireUser }, async (_request, reply) => { reply.send({ ok: true }); setTimeout(async () => { await built.close(); assert.equal(mongoose.connection.name, database); await mongoose.connection.dropDatabase(); await mongoose.disconnect(); process.exit(0); }, 100); });
    return built;
  };
  app = await makeApp(); await app.ready();
  const token = await sessions.create({ userId: "admin", remember: false, agent: "Current fixture browser" }, 1200);
  const otherToken = await sessions.create({ userId: "other", remember: false }, 1200);
  const cookies = { [cookieName(config)]: token }, otherCookies = { [cookieName(config)]: otherToken };
  const get = (url: string) => app!.inject({ url, cookies }); const post = (url: string, payload: object) => app!.inject({ method: "POST", url, payload, cookies });
  for (const url of ["/api/settings", "/api/drafts", "/api/analytics", "/api/signals", "/api/recommendations", "/api/search?q=React", "/api/auth/sessions"]) assert.equal((await app.inject(url)).statusCode, 401);
  const defaults = (await get("/api/settings")).json();
  const saved = await post("/api/settings", { revision: defaults.revision, value: { ...defaults.data, workspaceName: "Verified Workspace", scanInterval: "5 minutes", concurrentJobs: "3", userThreshold: 60, timeZone: "Asia/Tokyo" } });
  assert.equal(saved.statusCode, 200, saved.body); assert.equal(runtime.intervalSeconds, 300); assert.equal(runtime.accountConcurrency, 3);
  assert.equal((await post("/api/settings", { revision: defaults.revision, value: defaults.data })).statusCode, 409);
  assert.equal((await post("/api/settings", { revision: 1, value: { ...saved.json().data, retentionMessages: "Forever" } })).statusCode, 400);
  const created = await post("/api/drafts", { title: "Persisted template", body: "Hello {user}, welcome to {server}.", folder: "Community", tags: ["Welcome"], status: "ready", template: true });
  assert.equal(created.statusCode, 201, created.body); let draft = created.json().data;
  const updated = await post(`/api/drafts/${draft.id}`, { revision: draft.revision, action: "save", value: { title: draft.title, body: "Updated persisted draft", folder: draft.folder, tags: draft.tags, status: "ready", template: true } });
  assert.equal(updated.statusCode, 200, updated.body);
  assert.equal((await post(`/api/drafts/${draft.id}`, { revision: draft.revision, action: "trash" })).statusCode, 409);
  assert.equal((await app.inject({ method: "POST", url: `/api/drafts/${draft.id}`, cookies: otherCookies, payload: { revision: 1, action: "trash" } })).statusCode, 409);
  draft = updated.json().data;
  draft = (await post(`/api/drafts/${draft.id}`, { revision: draft.revision, action: "trash" })).json().data; assert.equal(draft.trashed, true);
  draft = (await post(`/api/drafts/${draft.id}`, { revision: draft.revision, action: "restore" })).json().data; assert.equal(draft.trashed, false);
  assert.equal((await post(`/api/drafts/${draft.id}`, { revision: draft.revision, action: "delete" })).statusCode, 409);
  const analytics = await get("/api/analytics"); assert.equal(analytics.statusCode, 200, analytics.body); assert.equal(analytics.json().data.kpis[0].value, 7);
  assert.equal((await readableScope({}, true)).channels.length, 2, "Reports must not download thousands of mapped channels without retained history.");
  assert.equal(analytics.json().data.channelTypes.find((item: { name: string }) => item.name === "Text").channels, 2001);
  const overview = await get("/api/overview"); assert.equal(overview.statusCode, 200, overview.body); assert.equal(overview.json().data.metrics.messages, 7); assert.ok(overview.json().data.recentMessages.every((item: { text: string }) => !item.text.includes("hidden-sentinel")));
  assert.equal((await get(`/api/channels/${deniedChild._id}/messages`)).statusCode, 403);
  assert.equal((await get(`/api/channels/${deniedChild._id}/users/30002/profile`)).statusCode, 403);
  const filtered = await get(`/api/analytics?accountId=${actors[1]._id}`); assert.equal(filtered.json().data.kpis[0].value, 1);
  assert.equal((await get("/api/analytics?hours=48")).statusCode, 400);
  const signals = (await get("/api/signals")).json().data; assert.equal(signals.length, 2); assert.ok(signals.every((signal: { username: string }) => signal.username !== "SafetyGuide"));
  const signal = signals.find((item: { username: string }) => item.username === "CredentialRequest");
  assert.equal((await post(`/api/signals/${signal.id}/review`, { status: "reviewed", note: "Checked by fixture reviewer" })).statusCode, 200);
  const reviewed = (await get("/api/signals")).json().data.find((item: { id: string }) => item.id === signal.id); assert.equal(reviewed.status, "reviewed"); assert.equal(reviewed.notes.length, 1);
  assert.equal((await SignalReview.findOne({ key: signal.id }).lean() as unknown as { evidence?: unknown }).evidence, undefined, "Review metadata must not duplicate message bodies.");
  for (const query of ["hidden-sentinel", "expired-sentinel"]) assert.equal((await get(`/api/search?q=${query}`)).json().data.length, 0);
  const found = (await get("/api/search?q=React")).json().data; assert.equal(found.filter((item: { kind: string }) => item.kind === "message").length, 1); assert.ok(found.some((item: { kind: string }) => item.kind === "user"));
  assert.equal((await get("/api/search?q=%5B%24ne%5D")).statusCode, 200);
  const recommendations = (await get("/api/recommendations")).json().data; assert.ok(recommendations.some((item: { original: string }) => item.original.includes("React"))); assert.equal(aiCalls, 0);
  const rec = recommendations.find((item: { original: string }) => item.original.includes("React"));
  const reply = await post(`/api/recommendations/${rec.id}/reply`, { tone: "Professional", length: "Short", language: "English", goal: "Be helpful", useContext: false }); assert.equal(reply.statusCode, 200, reply.body); assert.equal(aiCalls, 1); assert.ok(reply.json().data.text.includes("React"));
  assert.equal((await post("/api/drafts", { title: "AI reply", body: reply.json().data.text, folder: "Support", tags: [], status: "draft", template: false })).statusCode, 201);
  await app.close(); app = await makeApp(); await app.ready();
  assert.equal(runtime.intervalSeconds, 300); assert.equal((await get("/api/settings")).json().data.workspaceName, "Verified Workspace");
  assert.equal((await get("/api/drafts")).json().data.find((item: { id: string }) => item.id === draft.id).body, "Updated persisted draft");
  assert.equal((await get("/api/signals")).json().data.find((item: { id: string }) => item.id === signal.id).status, "reviewed");
  const extra = await sessions.create({ userId: "admin", remember: true, agent: "Other fixture browser" }, 1200);
  const listed = (await get("/api/auth/sessions")).json().data; assert.equal(listed.length, 2); assert.ok(listed.some((item: { current: boolean }) => item.current));
  const other = listed.find((item: { current: boolean }) => !item.current);
  assert.equal((await post(`/api/auth/sessions/${other.id}/revoke`, {})).json().data.removed, true); assert.equal(await sessions.get(extra), null);
  // Permission changes must bypass previously computed report results immediately.
  await Channel.updateMany({ providerChannelId: "20001" }, { $set: { restricted: true } });
  assert.equal((await get("/api/analytics")).json().data.kpis[0].value, 0); assert.equal((await get("/api/signals")).json().data.length, 0); assert.equal((await get("/api/search?q=React")).json().data.length, 0);
  await Channel.updateMany({ providerChannelId: "20001" }, { $set: { restricted: false } });
  console.log("PASS: persisted settings and runtime scheduler changes, draft CRUD/conflicts/ownership/restart, deduplicated 24-hour reports, permission-safe search, explainable signals with durable reviews, explicit AI generation and draft save, and owned session revocation.");
  if (process.argv.includes("--serve")) {
    await app.listen({ port: 4100, host: "127.0.0.1" }); serving = true;
    console.log("Workspace browser fixture: http://127.0.0.1:4100, login workspace-test / workspace-test-password");
  }
} finally {
  if (!serving) { await app?.close(); if (mongoose.connection.readyState === 1) { assert.equal(mongoose.connection.name, database); assert.match(database, /^orbitsentry_workspace_[a-f0-9]{14}$/); await mongoose.connection.dropDatabase(); } await mongoose.disconnect(); }
}
