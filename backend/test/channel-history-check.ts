// Real MongoDB + authenticated API regression. All Discord reads use synthetic pages.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { cookieName } from "../src/cookies.js";
import { MemorySessionStore } from "../src/sessions.js";
import { encryptCredential } from "../src/credential-vault.js";
import { Account, Channel, IndexedMessage, ScanJob, Server } from "../src/models/domain.js";
import { afterSnowflake, scanWindow } from "../src/scan-window.js";
import { DiscordReadError } from "../src/discord-reader.js";
import { runScanWorkflow } from "../src/scan-workflow.js";

const database = `orbitsentry_view_${randomUUID().replaceAll("-", "").slice(0, 14)}`;
const config = loadConfig({ ...process.env, NODE_ENV: "test", ACCOUNT_ENCRYPTION_KEY: randomBytes(32).toString("base64") });
const makeMessage = (time: number, label: string) => ({ id: (BigInt(afterSnowflake(new Date(time))) + 1n).toString(), timestamp: new Date(time).toISOString(), content: label,
  author: { id: "123456789012345678", username: "fixture", avatar: null, discriminator: "0001" } });
const now = Date.now();
const history = Array.from({ length: 350 }, (_, index) => makeMessage(now - 600000 + index * 1000, `Synthetic ${index}`));
history.unshift(makeMessage(now - 25 * 3600000, "Expired"));
history.push(makeMessage(now + 48 * 3600000, "Future"));
const calls: string[] = [];
let block = false;
let entered = false;
let release: () => void = () => {};
let app: Awaited<ReturnType<typeof buildApp>> | undefined;
try {
  await mongoose.connect(config.MONGODB_URI, { dbName: database, serverSelectionTimeoutMS: 15000, maxPoolSize: 5, autoCreate: false, autoIndex: false });
  await Promise.all([ScanJob.createIndexes(), IndexedMessage.createIndexes()]);
  const actors = await Account.insertMany(["empty-session", "readable-session"].map(alias => ({ alias, identifier: alias, status: "online" as const, autoScanEnabled: false,
    encryptedCredential: encryptCredential(JSON.stringify({ authorization: alias }), config.ACCOUNT_ENCRYPTION_KEY!) })));
  const servers = await Server.insertMany(actors.map(actor => ({ accountId: actor._id, providerGuildId: "10001", name: "Shared fixture" })));
  const cursor = afterSnowflake(new Date(now - 2 * 86400000));
  const channels = await Channel.insertMany(servers.map(server => ({ serverId: server._id, providerChannelId: "20001", name: "chat", channelType: 0,
    messageCursor: cursor, historyScannedAt: new Date(now - 2 * 86400000), lastProcessedJob: "keep-worker-position", backlog: true })));
  const failed = await Channel.create({ serverId: servers[1]._id, providerChannelId: "20002", name: "temporarily-failed", channelType: 0 });
  const sessions = new MemorySessionStore();
  app = await buildApp(config, { sessions, enableScanWorker: false, enableChannelHistory: true,
    users: { findByLoginId: async () => null, findById: async () => ({ id: "admin", loginId: "fixture", passwordHash: "unused" }) },
    scanReader: (session, checkpoint) => async path => {
      calls.push(`${session.authorization}:${path}`);
      await checkpoint();
      if (path.includes("/channels/20002/")) throw new DiscordReadError(502, "Synthetic upstream failure.");
      if (session.authorization === "empty-session") return [];
      if (block) { entered = true; await new Promise<void>(resolve => { release = resolve; }); }
      const url = new URL(path, "https://discord.com");
      const after = url.searchParams.get("after");
      const before = url.searchParams.get("before");
      const eligible = history.filter(message => (!after || BigInt(message.id) > BigInt(after)) && (!before || BigInt(message.id) < BigInt(before)));
      const size = Number(url.searchParams.get("limit"));
      return (after ? eligible.slice(0, size) : eligible.slice(-size)).toReversed();
    },
  });
  await app.ready();
  const cookies = { [cookieName(config)]: await sessions.create({ userId: "admin", remember: false }, 1200) };
  const endpoint = `/api/channels/${channels[0]._id}/messages`;
  const get = async (suffix = "") => {
    const response = await app!.inject({ url: endpoint + suffix, cookies });
    assert.equal(response.statusCode, 200, response.body);
    return response.json();
  };
  assert.equal((await app.inject({ url: endpoint })).statusCode, 401);
  const [first, same] = await Promise.all([get(), get()]);
  assert.equal(first.data.length, 100); assert.deepEqual(first.data, same.data);
  assert.equal(calls.length, 2, "Simultaneous views coalesce; an empty first membership must not hide a readable second account.");
  assert.equal(first.sync.checked, true); assert.equal(first.pagination.hasMore, true);
  assert.equal(await IndexedMessage.countDocuments(), 100);
  const seen = new Set<string>();
  let page = first;
  while (true) {
    for (const message of page.data) { assert.ok(!seen.has(message.providerMessageId)); seen.add(message.providerMessageId); }
    if (!page.pagination.hasMore) break;
    assert.ok(page.pagination.nextCursor);
    page = await get(`?limit=137&before=${encodeURIComponent(page.pagination.nextCursor)}&until=${encodeURIComponent(first.pagination.windowEndAt)}`);
  }
  assert.equal(seen.size, 350, "Every message is reachable across multiple uncached older pages.");
  assert.equal(await IndexedMessage.countDocuments(), 350);
  assert.equal(await IndexedMessage.countDocuments({ $or: [{ sentAt: { $lt: scanWindow().since } }, { sentAt: { $gt: new Date() } }] }), 0);
  for (const channel of await Channel.find({ providerChannelId: "20001" }).lean()) {
    assert.equal(channel.messageCursor, cursor); assert.equal(channel.lastProcessedJob, "keep-worker-position"); assert.equal(channel.backlog, true);
    assert.equal(channel.historyScannedAt?.getTime(), now - 2 * 86400000);
  }
  console.log("PASS: empty local channels load immediately, shared-account fallback works, concurrent views coalesce, all 350 messages paginate without gaps, and scanner cursors/24-hour retention are preserved.");
  const newMessages = Array.from({ length: 230 }, (_, index) => makeMessage(Date.now() - 2000 + index, `New ${index}`));
  history.splice(history.length - 1, 0, ...newMessages);
  const newIds = new Set<string>(); let after = first.pagination.newestCursor; let until: string | undefined;
  for (let round = 0; round < 6; round++) {
    const next = await get(`?limit=73&after=${encodeURIComponent(after)}${until ? `&until=${encodeURIComponent(until)}` : ""}`);
    until ??= next.pagination.windowEndAt;
    for (const message of next.data) { assert.ok(!newIds.has(message.providerMessageId)); newIds.add(message.providerMessageId); }
    if (!next.pagination.hasMore) break;
    after = next.pagination.nextCursor;
  }
  assert.equal(newIds.size, 230, "Live pages catch up past one provider page without skipping the burst.");
  const unavailable = await app.inject({ url: `/api/channels/${failed._id}/messages`, cookies });
  assert.equal(unavailable.statusCode, 503); assert.match(unavailable.json().error, /refresh/);
  await IndexedMessage.create({ channelId: failed._id, providerMessageId: newMessages[0].id, author: "fixture", text: "Saved content", sentAt: new Date(newMessages[0].timestamp), authorId: "123456789012345678", contentVersion: 1 });
  const fallback = await app.inject({ url: `/api/channels/${failed._id}/messages`, cookies });
  assert.equal(fallback.statusCode, 200); assert.equal(fallback.json().data.length, 1); assert.ok(fallback.json().sync.error);
  console.log("PASS: live catch-up retains all 230 new messages; temporary errors show a retry error instead of false emptiness and preserve cached messages.");
  // Unchanged topology is observed for activity but does not rewrite every stored channel.
  const voice = await Channel.create({ serverId: servers[0]._id, providerChannelId: "20003", name: "Voice", category: "Text channels", channelType: 2, description: "", parentProviderChannelId: null, providerLastMessageId: null });
  await Server.updateOne({ _id: servers[0]._id }, { $set: { channelsMappedJobId: "old", status: "monitored" } });
  const mapJob = await ScanJob.create({ accountId: actors[0]._id, guildsComplete: true, refreshMembership: false, windowEndAt: new Date() });
  await runScanWorkflow({ jobId: String(mapJob._id), accountId: String(actors[0]._id), checkpoint: async () => {}, pageSize: 50, pagesPerChannel: 1, discoverySeconds: 3600,
    saveJob: async patch => { await ScanJob.updateOne({ _id: mapJob._id }, { $set: patch }); },
    get: async path => path.endsWith("/threads/active") ? { threads: [] } : [{ id: "20003", name: "Voice", type: 2, last_message_id: null }],
  });
  const unchanged = await Channel.findById(voice._id).lean();
  assert.equal(unchanged?.updatedAt.getTime(), voice.updatedAt.getTime()); assert.equal(unchanged?.present, true);
  console.log("PASS: incremental topology refresh retains unchanged channels without rewriting them.");
  // A latest-page preview on a never-scanned channel must not become an inferred scan cursor.
  const fresh = await Channel.create({ serverId: servers[1]._id, providerChannelId: "20004", name: "never-scanned", channelType: 0 });
  const preview = await app.inject({ url: `/api/channels/${fresh._id}/messages`, cookies });
  assert.equal(preview.statusCode, 200); assert.equal(preview.json().data.length, 100);
  assert.equal(await IndexedMessage.countDocuments({ channelId: fresh._id, previewOnly: true }), 100);
  const backfill = await ScanJob.create({ accountId: actors[1]._id, guildsComplete: true, mapComplete: true, refreshMembership: false, windowEndAt: new Date() });
  await runScanWorkflow({ jobId: String(backfill._id), accountId: String(actors[1]._id), checkpoint: async () => {}, pageSize: 100, pagesPerChannel: 10, discoverySeconds: 3600,
    saveJob: async patch => { await ScanJob.updateOne({ _id: backfill._id }, { $set: patch }); },
    get: async path => {
      const url = new URL(path, "https://discord.com");
      if (!path.includes("/channels/20004/")) return [];
      return history.filter(message => BigInt(message.id) > BigInt(url.searchParams.get("after")!)).slice(0, Number(url.searchParams.get("limit"))).toReversed();
    },
  });
  assert.equal(await IndexedMessage.countDocuments({ channelId: fresh._id }), 580);
  assert.equal(await IndexedMessage.countDocuments({ channelId: fresh._id, previewOnly: true }), 0);
  console.log("PASS: preview pages cannot skip the unscanned gap; background backfill recovers all 580 messages.");
  await Channel.updateMany({ _id: { $in: channels.map(channel => channel._id) } }, { $set: { present: true } });
  block = true;
  const interrupted = app.inject({ url: endpoint + "?limit=99", cookies }).then(response => response);
  const deadline = Date.now() + 10000;
  while (!entered && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
  assert.ok(entered);
  const disconnect = await app.inject({ method: "POST", url: `/api/accounts/${actors[1]._id}/disconnect`, cookies });
  assert.equal(disconnect.statusCode, 200); release();
  assert.equal((await interrupted).statusCode, 503);
  assert.equal(await IndexedMessage.countDocuments({ channelId: channels[1]._id }), 0);
  console.log("PASS: disconnect interrupts active channel refresh and cannot recreate removed messages.");
} finally {
  release(); await app?.close();
  if (mongoose.connection.readyState === 1) { assert.equal(mongoose.connection.name, database); assert.match(database, /^orbitsentry_view_[a-f0-9]{14}$/); await mongoose.connection.dropDatabase(); }
  await mongoose.disconnect();
}
