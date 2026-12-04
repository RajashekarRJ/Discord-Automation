// Authenticated API regression against a disposable MongoDB database; Discord responses are synthetic.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { createMongoLookup } from "../src/mongo-lookup.js";
import { cookieName } from "../src/cookies.js";
import { MemorySessionStore } from "../src/sessions.js";
import { encryptCredential } from "../src/credential-vault.js";
import { Account, Channel, IndexedMessage, Server } from "../src/models/domain.js";
import { afterSnowflake } from "../src/scan-window.js";
import { DiscordReadError } from "../src/discord-reader.js";
import { hashPassword } from "../src/passwords.js";
import { LiveEvents } from "../src/live-events.js";

const database = `orbitsentry_direct_${randomUUID().replaceAll("-", "").slice(0, 14)}`;
const serve = process.argv.includes("--serve");
const config = loadConfig({ ...process.env, NODE_ENV: "test", PORT: "4100", WEB_ORIGIN: "http://localhost:3000,http://localhost:3200", LOGIN_ALLOWED_IPS: "", TRUST_PROXY: "", ACCOUNT_ENCRYPTION_KEY: randomBytes(32).toString("base64") });
const now = Date.now(), userId = "123456789012345678";
const make = (at: number, index: number, label: string) => ({ id: (BigInt(afterSnowflake(new Date(at))) + 1n).toString(), timestamp: new Date(at).toISOString(),
  content: index === 279 ? "**Original forum conversation**\nThis reply was posted 28 days ago. It is readable without saving it in MongoDB." : `${label} ${index + 1}`,
  author: { id: userId, username: "community_member", global_name: "Community Member", avatar: null, discriminator: "0", email: "must-not-leak@example.test" },
  attachments: [], embeds: index === 278 ? [{ title: "Project details", description: "Older rich messages use the same renderer.", color: 0x5865f2 }] : [], mentions: [], type: 0 });
const old = Array.from({ length: 280 }, (_, index) => make(now - 28 * 86400000 + index * 1000, index, "Old forum message"));
const recent = Array.from({ length: 350 }, (_, index) => make(now - 3600000 + index * 1000, index, "Recent channel message"));
const messages = new Map([["50001", old], ["20001", recent]]);
const events = new LiveEvents();
let app: Awaited<ReturnType<typeof buildApp>> | undefined;
let cleanupStarted = false;
async function cleanup() {
  if (cleanupStarted) return; cleanupStarted = true;
  await app?.close();
  if (mongoose.connection.readyState === 1) { assert.equal(mongoose.connection.name, database); assert.match(database, /^orbitsentry_direct_[a-f0-9]{14}$/); await mongoose.connection.dropDatabase(); }
  await mongoose.disconnect();
}
try {
  await mongoose.connect(config.MONGODB_URI, { dbName: database, maxPoolSize: 3, autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 15000, ...(config.MONGODB_DNS_FALLBACK ? { lookup: createMongoLookup() } : {}) });
  const actors = await Account.insertMany(["denied", "readable"].map(alias => ({ alias: alias === "readable" ? "Connected account" : "Other account", identifier: `@${alias}`, status: "online" as const,
    providerUserId: userId, autoScanEnabled: false, encryptedCredential: encryptCredential(JSON.stringify({ authorization: alias }), config.ACCOUNT_ENCRYPTION_KEY!) })));
  const servers = await Server.insertMany(actors.map(actor => ({ accountId: actor._id, providerGuildId: "10001", name: "Freelancer Community", status: "monitored" as const, channelsMappedJobId: "preserve", channels: 2 })));
  const parents = await Channel.insertMany(servers.map(server => ({ serverId: server._id, providerChannelId: "40001", name: "『💬』bots", channelType: 15, category: "Marketplace" })));
  const posts = await Channel.insertMany(servers.map(server => ({ serverId: server._id, providerChannelId: "50001", name: "Looking for someone who can code me a discord bot", channelType: 11,
    category: "Marketplace", parentProviderChannelId: "40001", threadArchived: true, threadMessageCount: 279, messageCursor: "12345", lastProcessedJob: "preserve", providerLastMessageId: old.at(-1)!.id })));
  const channels = await Channel.insertMany(servers.map(server => ({ serverId: server._id, providerChannelId: "20001", name: "recent-chat", channelType: 0, category: "Community", providerLastMessageId: recent.at(-1)!.id })));
  await IndexedMessage.createIndexes();
  const user = { id: "history-fixture-admin", loginId: "history-test", passwordHash: await hashPassword("history-test-password") };
  const sessions = new MemorySessionStore();
  app = await buildApp(config, { events, sessions, enableScanWorker: false, enableChannelHistory: true,
    users: { findByLoginId: async id => id === user.loginId ? user : null, findById: async id => id === user.id ? user : null },
    scanReader: (session, checkpoint) => async path => {
      await checkpoint();
      if (session.authorization === "denied") throw new DiscordReadError(403, "Synthetic denied membership");
      const url = new URL(path, "https://discord.com");
      if (path.includes("/threads/search?")) return { threads: [{ id: "50001", type: 11, name: posts[0].name, parent_id: "40001", message_count: 279, last_message_id: old.at(-1)!.id, thread_metadata: { archived: true } }], has_more: false };
      const match = path.match(/^\/channels\/(\d+)\/messages(?:\/(\d+))?(?:\?|$)/);
      if (match) {
        const history = messages.get(match[1]) ?? [];
        if (url.searchParams.has("around")) return history.filter(message => message.id === url.searchParams.get("around")).slice(0, 1);
        if (match[2]) { const found = history.find(message => message.id === match[2]); if (!found) throw new DiscordReadError(404, "Deleted message"); return found; }
        const before = url.searchParams.get("before"), after = url.searchParams.get("after"), limit = Number(url.searchParams.get("limit"));
        const eligible = history.filter(message => (!before || BigInt(message.id) < BigInt(before)) && (!after || BigInt(message.id) > BigInt(after)));
        return (after ? eligible.slice(0, limit) : eligible.slice(-limit)).toReversed();
      }
      if (path === `/users/${userId}`) return { id: userId, username: "community_member", global_name: "Community Member", avatar: null };
      if (path.includes(`/users/${userId}/profile?`)) return { user: { id: userId, username: "community_member" }, connected_accounts: [] };
      if (path === `/guilds/10001/members/${userId}`) return { joined_at: "2022-01-01T00:00:00Z", roles: [] };
      if (path === "/guilds/10001/roles" || path === "/users/@me/relationships") return [];
      if (path.startsWith("/users/@me/guilds")) return [{ id: "10001", name: "Freelancer Community", icon: null }];
      throw new Error(`Unexpected fixture read: ${url.pathname}`);
    },
  });
  if (serve) app.post("/test/add-history-message", async () => {
    const message = make(Date.now() - 10, 300, "Live forum update"); old.push(message); events.publish("scan", { accountId: String(actors[1]._id) }); return { added: 1 };
  });
  const cookies = { [cookieName(config)]: await sessions.create({ userId: user.id, remember: false }, 3600) };
  const get = (url: string) => app!.inject({ url, cookies });
  const endpoint = `/api/channels/${posts[0]._id}/messages`;
  assert.equal((await app.inject(endpoint + "?source=discord")).statusCode, 401);
  assert.equal((await get(endpoint + "?source=unknown")).statusCode, 400);
  assert.equal((await get(`/api/channels/${parents[0]._id}/messages?source=discord`)).statusCode, 400);
  const first = await get(endpoint + "?source=discord"); assert.equal(first.statusCode, 200, first.body);
  assert.equal(first.headers["cache-control"], "no-store"); assert.equal(first.json().source, "discord"); assert.equal(first.json().data.length, 100);
  assert.ok(!first.body.includes("must-not-leak")); assert.equal(first.json().sync.messages, undefined);
  const seen = new Set<string>(); let page = first.json();
  while (true) {
    for (const message of page.data) { assert.ok(!seen.has(message.providerMessageId)); seen.add(message.providerMessageId); }
    if (!page.pagination.hasMore) break;
    const response = await get(endpoint + `?source=discord&limit=137&before=${encodeURIComponent(page.pagination.nextCursor)}&until=${encodeURIComponent(first.json().pagination.windowEndAt)}`);
    assert.equal(response.statusCode, 200, response.body); page = response.json();
  }
  assert.equal(seen.size, 280); assert.equal(await IndexedMessage.countDocuments(), 0);
  const savedOnly = await get(endpoint); assert.equal(savedOnly.statusCode, 200, savedOnly.body); assert.equal(savedOnly.json().data.length, 0);
  const recentEndpoint = `/api/channels/${channels[0]._id}/messages`;
  let response = await get(recentEndpoint + "?source=discord&limit=200"); assert.equal(response.statusCode, 200, response.body);
  const latest = response.json(); assert.equal(latest.data.length, 200); assert.equal(await IndexedMessage.countDocuments(), 0);
  response = await get(recentEndpoint + `?source=discord&limit=200&before=${encodeURIComponent(latest.pagination.nextCursor)}&until=${encodeURIComponent(latest.pagination.windowEndAt)}`);
  assert.equal(response.statusCode, 200, response.body); assert.equal(response.json().data.length, 150);
  const burst = Array.from({ length: 230 }, (_, index) => make(Date.now() - 1000 + index, index, "New burst message")); recent.push(...burst);
  let after = latest.pagination.newestCursor; const burstSeen = new Set<string>(); const until = new Date().toISOString();
  for (let round = 0; round < 5; round++) {
    const next = await get(recentEndpoint + `?source=discord&limit=73&after=${encodeURIComponent(after)}&until=${encodeURIComponent(until)}`);
    assert.equal(next.statusCode, 200, next.body);
    const data = next.json(); for (const message of data.data) { assert.ok(!burstSeen.has(message.providerMessageId)); burstSeen.add(message.providerMessageId); }
    if (!data.pagination.hasMore) break; after = data.pagination.nextCursor;
  }
  assert.equal(burstSeen.size, 230); assert.equal(await IndexedMessage.countDocuments(), 0);
  console.log("PASS: all 280 older forum messages, 350 recent messages, and a 230-message live burst load without gaps, duplicate membership entries, or saving direct history to MongoDB.");
  const profile = `/api/channels/${posts[0]._id}/users/${userId}/profile`;
  assert.equal((await get(profile)).statusCode, 404);
  const verified = await get(profile + `?messageId=${old[0].id}`); assert.equal(verified.statusCode, 200, verified.body); assert.equal(verified.json().data.userId, userId);
  assert.equal((await get(profile.replace(userId, "999999999999999999") + `?messageId=${old[0].id}`)).statusCode, 404);
  assert.equal((await get(profile + "?messageId=999999999999999999")).statusCode, 404);
  assert.equal((await Channel.findById(posts[1]._id).lean())?.restricted, false, "A deleted message must not hide its channel.");
  await Channel.updateMany({ _id: { $in: parents.map(parent => parent._id) } }, { $set: { restricted: true } });
  assert.equal((await get(endpoint + "?source=discord")).statusCode, 403);
  assert.equal((await get(profile + `?messageId=${old[0].id}`)).statusCode, 403);
  await Channel.updateOne({ _id: parents[1]._id }, { $set: { restricted: false } });
  const state = await Channel.findById(posts[1]._id).lean(); assert.equal(state?.messageCursor, "12345"); assert.equal(state?.lastProcessedJob, "preserve");
  const retained = await get(recentEndpoint); assert.equal(retained.statusCode, 200, retained.body); assert.equal(retained.json().data.length, 100);
  assert.equal(await IndexedMessage.countDocuments({ sentAt: { $lt: new Date(Date.now() - 86400000) } }), 0);
  const ttl = (await IndexedMessage.collection.indexes()).find(index => index.key.sentAt === 1 && Object.keys(index.key).length === 1); assert.equal(ttl?.expireAfterSeconds, 86400);
  console.log("PASS: older avatar profiles require exact author proof; forged/deleted proofs and inaccessible parent forums are rejected; MongoDB TTL remains one day and scanner cursors remain unchanged.");
  if (serve) {
    await app.listen({ port: 4100, host: "127.0.0.1" });
    console.log(JSON.stringify({ ready: true, url: `http://localhost:3200/channels?server=${servers[0]._id}&channel=${posts[1]._id}`, database, login: user.loginId }));
    process.once("SIGINT", () => { void cleanup().then(() => process.exit(0)); }); process.once("SIGTERM", () => { void cleanup().then(() => process.exit(0)); });
    await new Promise(() => {});
  }
} finally { await cleanup(); }
