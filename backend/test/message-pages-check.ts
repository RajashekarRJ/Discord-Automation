// Real MongoDB regression. All data is synthetic and isolated in a disposable database.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { cookieName } from "../src/cookies.js";
import { Account, Channel, IndexedMessage, ScanJob, Server } from "../src/models/domain.js";
import { MemorySessionStore } from "../src/sessions.js";
import { encryptCredential } from "../src/credential-vault.js";

const database = `orbitsentry_messages_${randomUUID().replaceAll("-", "").slice(0, 14)}`;
const config = loadConfig({ ...process.env, NODE_ENV: "test", ACCOUNT_ENCRYPTION_KEY: randomBytes(32).toString("base64") });
const count = 5000, now = Date.now(), baseId = 100000000000000000n, authorId = "123456789012345678";
let app: Awaited<ReturnType<typeof buildApp>> | undefined;
let metadataReads = 0;
let legacy: object | undefined;
try {
  await mongoose.connect(config.MONGODB_URI, { dbName: database, serverSelectionTimeoutMS: 15000 });
  await Promise.all([Account.init(), Server.init(), Channel.init(), ScanJob.init(), IndexedMessage.init()]);
  const accounts = await Account.insertMany(["One", "Two"].map(alias => ({ alias, identifier: alias, status: "online" as const, autoScanEnabled: false,
    encryptedCredential: encryptCredential('{"authorization":"synthetic-session"}', config.ACCOUNT_ENCRYPTION_KEY!) })));
  const servers = await Server.insertMany(accounts.map(account => ({ accountId: account._id, providerGuildId: "10001", name: "Shared history" })));
  const channels = await Channel.insertMany(servers.map(server => ({ serverId: server._id, providerChannelId: "20001", name: "general", channelType: 0, messageCursor: "999999999999999999", historyScannedAt: new Date() })));
  for (const channel of channels) for (let offset = 0; offset < count; offset += 1000) await IndexedMessage.insertMany(Array.from({ length: Math.min(1000, count - offset) }, (_, index) => ({
    channelId: channel._id, providerMessageId: String(baseId + BigInt(offset + index)), author: "Test Author", authorId, authorUsername: "test_author", authorDiscriminator: "0001",
    text: `Saved message ${offset + index} `.padEnd(4000, "x"), contentVersion: 1, attachments: [], embeds: [], sentAt: new Date(now - Math.ceil((count - offset - index) / 4) * 1000),
  })));
  await IndexedMessage.insertMany([
    { channelId: channels[0]._id, providerMessageId: "999999999999999990", author: "Expired", text: "Must not appear", sentAt: new Date(now - 25 * 3600000) },
    { channelId: channels[0]._id, providerMessageId: "999999999999999991", author: "Future", text: "Must not appear", sentAt: new Date(now + 300000) },
  ]);
  const sessions = new MemorySessionStore();
  app = await buildApp(config, { sessions, enableScanWorker: false,
    users: { findByLoginId: async () => null, findById: async () => ({ id: "admin", loginId: "test", passwordHash: "unused" }) },
    scanReader: () => async path => { metadataReads++; assert.ok(path.startsWith("/channels/20001/messages?")); assert.ok(legacy); return [legacy]; },
  });
  const cookies = { [cookieName(config)]: await sessions.create({ userId: "admin", remember: false }, 300) };
  const endpoint = `/api/channels/${channels[0]._id}/messages`;
  const get = async (query = "") => { const response = await app!.inject({ url: `${endpoint}${query}`, cookies }); assert.equal(response.statusCode, 200, response.body); return response.json(); };
  const initial = await get("?limit=137");
  assert.equal(initial.data.length, 137); assert.equal(initial.pagination.hasMore, true);
  const seen = new Set<string>(); let page = initial;
  while (true) {
    const ids = page.data.map((message: { providerMessageId: string }) => message.providerMessageId);
    const sorted = [...page.data].sort((a, b) => Date.parse(a.time) - Date.parse(b.time) || a.providerMessageId.localeCompare(b.providerMessageId));
    assert.deepEqual(ids, sorted.map(message => message.providerMessageId));
    for (const id of ids) { assert.ok(!seen.has(id), "Shared copies and timestamp ties must not duplicate across pages."); seen.add(id); }
    if (!page.pagination.hasMore) break;
    assert.ok(page.pagination.nextCursor);
    page = await get(`?limit=137&before=${encodeURIComponent(page.pagination.nextCursor)}&until=${encodeURIComponent(initial.pagination.windowEndAt)}`);
  }
  assert.equal(seen.size, count, "All retained history must be reachable beyond the old 200-message cap.");
  assert.equal(metadataReads, 0, "Fresh metadata must not trigger repeated Discord reads.");
  assert.equal((await app.inject({ url: `${endpoint}?before=bad`, cookies })).statusCode, 400);
  assert.equal((await app.inject({ url: `${endpoint}?before=${initial.pagination.oldestCursor}&after=${initial.pagination.newestCursor}`, cookies })).statusCode, 400);
  const burstStart = Date.now() - 500;
  await IndexedMessage.insertMany(Array.from({ length: 350 }, (_, index) => ({ channelId: channels[1]._id, providerMessageId: String(baseId + 10000n + BigInt(index)),
    author: "New Author", authorId, authorUsername: "test_author", text: `New ${index}`, contentVersion: 1, sentAt: new Date(burstStart + index) })));
  const newIds = new Set<string>(); let after = initial.pagination.newestCursor; let until: string | undefined;
  while (true) {
    const next = await get(`?limit=73&after=${encodeURIComponent(after)}${until ? `&until=${encodeURIComponent(until)}` : ""}`);
    until ??= next.pagination.windowEndAt;
    for (const message of next.data) { assert.ok(!newIds.has(message.providerMessageId)); newIds.add(message.providerMessageId); }
    if (!next.pagination.hasMore) break;
    after = next.pagination.nextCursor;
  }
  assert.equal(newIds.size, 350, "A live burst larger than a page must catch up without gaps.");
  const channelBefore = JSON.stringify(await Channel.find().sort({ _id: 1 }).lean());
  const legacyId = "999999999999999992", legacyTime = new Date(Date.now() - 1).toISOString();
  legacy = { id: legacyId, timestamp: legacyTime, content: "Remote edited text", author: { id: authorId, username: "test_author" },
    attachments: [{ id: "30001", filename: "report.pdf", url: "https://cdn.discordapp.com/attachments/20001/30001/report.pdf", content_type: "application/pdf" }],
    embeds: [{ title: "Recovered embed", description: "**Visible formatting**" }] };
  await IndexedMessage.create({ channelId: channels[1]._id, providerMessageId: legacyId, author: "Test Author", authorId, text: "Original stored text", sentAt: new Date(legacyTime) });
  const recovered = (await get()).data.find((message: { providerMessageId: string }) => message.providerMessageId === legacyId);
  assert.equal(recovered.text, "Original stored text"); assert.equal(recovered.attachments[0].name, "report.pdf"); assert.equal(recovered.embeds[0].title, "Recovered embed");
  assert.equal(recovered.username, "test_author"); assert.equal(metadataReads, 1);
  await get(); assert.equal(metadataReads, 1, "Recovered metadata is persisted instead of repeatedly downloaded.");
  assert.equal(JSON.stringify(await Channel.find().sort({ _id: 1 }).lean()), channelBefore, "Viewing metadata must preserve scan cursors and flags.");
  await Channel.updateMany({}, { $set: { restricted: true } });
  assert.equal((await app.inject({ url: endpoint, cookies })).statusCode, 403);
  console.log("PASS: 5,000 unique messages / 10,000 copies / 40 MB bodies page without gaps, duplicates, or sort errors; ties, retention, snapshots and permissions preserved.");
  console.log("PASS: 350-message burst catches up; visible legacy media recovers once while original text and scan cursors remain unchanged.");
} finally {
  await app?.close();
  if (mongoose.connection.readyState === 1) { assert.equal(mongoose.connection.name, database); assert.match(database, /^orbitsentry_messages_[a-f0-9]{14}$/); await mongoose.connection.dropDatabase(); }
  await mongoose.disconnect();
}
