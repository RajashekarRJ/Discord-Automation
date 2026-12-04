// Authenticated real-MongoDB regression. Creates and removes only its own disposable database.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { cookieName } from "../src/cookies.js";
import { Account, Channel, IndexedMessage, ScanJob, Server } from "../src/models/domain.js";
import { MemorySessionStore } from "../src/sessions.js";
import { LiveEvents, type LiveEvent } from "../src/live-events.js";

const database = `orbitsentry_history_${randomUUID().replaceAll("-", "").slice(0, 14)}`;
const config = loadConfig({ ...process.env, NODE_ENV: "test" });
const events = new LiveEvents();
const received: LiveEvent[] = [];
const unsubscribe = events.subscribe((event) => received.push(event));
let app: Awaited<ReturnType<typeof buildApp>> | undefined;
try {
  await mongoose.connect(config.MONGODB_URI, { dbName: database, serverSelectionTimeoutMS: 15000 });
  await Promise.all([Account.init(), Channel.init(), Server.init(), ScanJob.init(), IndexedMessage.init()]);
  const nextScanAt = new Date(Date.now() + 60000);
  const accounts = await Account.insertMany(Array.from({ length: 7 }, (_, index) => ({ alias: `Synthetic ${index}`, identifier: `@synthetic_${index}`,
    status: "online" as const, autoScanEnabled: false, nextScanAt })));
  const server = await Server.create({ accountId: accounts[0]._id, name: "Saved structure", providerGuildId: "10001" });
  const channel = await Channel.create({ serverId: server._id, name: "general", providerChannelId: "20001", channelType: 0,
    messageCursor: "100000000000000001", historyScannedAt: new Date() });
  await IndexedMessage.create({ channelId: channel._id, providerMessageId: "100000000000000001", author: "Synthetic author", text: "Keep this message", sentAt: new Date() });
  await ScanJob.insertMany(Array.from({ length: 106 }, (_, index) => ({ accountId: accounts[0]._id, account: accounts[0].alias, active: false,
    status: (["completed", "failed", "restricted", "cancelled"] as const)[index % 4], progress: 100 })));
  const protectedJobs = await ScanJob.insertMany([
    ...(["processing", "queued", "paused"] as const).map((status, index) => ({ accountId: accounts[index + 1]._id, account: accounts[index + 1].alias, active: true, status })),
    { accountId: accounts[4]._id, account: accounts[4].alias, active: true, status: "completed" as const },
    { accountId: accounts[5]._id, account: accounts[5].alias, active: false, status: "queued" as const },
    { accountId: accounts[6]._id, account: accounts[6].alias, active: false, status: "completed" as const, updatedAt: new Date(Date.now() + 300000) },
  ]);
  const accountsBefore = JSON.stringify(await Account.find().sort({ _id: 1 }).lean());
  const channelBefore = JSON.stringify(await Channel.findById(channel._id).lean());
  const sessions = new MemorySessionStore();
  app = await buildApp(config, { events, sessions, enableScanWorker: false,
    users: { findByLoginId: async () => null, findById: async () => ({ id: "admin", loginId: "test", passwordHash: "unused" }) },
    scanReader: () => async () => { throw new Error("Clearing history must never read Discord."); },
  });
  const cookies = { [cookieName(config)]: await sessions.create({ userId: "admin", remember: false }, 300) };
  assert.equal((await app.inject({ method: "POST", url: "/api/scan-jobs/clear-history", payload: {} })).statusCode, 401);
  assert.equal((await app.inject("/api/database-storage")).statusCode, 401);
  assert.equal((await app.inject({ method: "POST", url: "/api/scan-jobs/clear-history", cookies, payload: {}, headers: { origin: "https://attacker.test" } })).statusCode, 403);
  assert.equal(await ScanJob.countDocuments(), 112);
  const before = await app.inject({ url: "/api/database-storage", cookies });
  assert.equal(before.statusCode, 200, before.body);
  const usage = before.json().data;
  assert.equal(usage.limitBytes, 512 * 1024 * 1024);
  assert.equal(usage.usedBytes, usage.dataBytes + usage.indexBytes);
  assert.ok(usage.dataBytes > 0 && usage.indexBytes > 0);
  const cleared = await app.inject({ method: "POST", url: "/api/scan-jobs/clear-history", cookies, payload: {} });
  assert.equal(cleared.statusCode, 200, cleared.body);
  assert.equal(cleared.json().data.removed, 106, "Clear all finished history, including records beyond the UI's 100-run history window.");
  assert.equal(await ScanJob.countDocuments(), 6);
  assert.equal(await ScanJob.countDocuments({ _id: { $in: protectedJobs.map((job) => job._id) } }), 6);
  assert.equal(await IndexedMessage.countDocuments(), 1);
  assert.equal(await Server.countDocuments(), 1);
  assert.equal(JSON.stringify(await Channel.findById(channel._id).lean()), channelBefore, "Saved message cursor and channel scan markers must not change.");
  assert.equal(JSON.stringify(await Account.find().sort({ _id: 1 }).lean()), accountsBefore, "Account schedules and automatic-sync settings must not change.");
  assert.deepEqual(received.filter((event) => event.type === "scan-history-cleared").map((event) => event.data), [{ before: cleared.json().data.before }]);
  const repeated = await app.inject({ method: "POST", url: "/api/scan-jobs/clear-history", cookies, payload: {} });
  assert.equal(repeated.json().data.removed, 0, "Clearing an empty history is idempotent and preserves runs newer than the request cutoff.");
  const after = (await app.inject({ url: "/api/database-storage", cookies })).json().data;
  assert.ok(after.dataBytes < usage.dataBytes, "Storage statistics reflect the deleted history instead of a mock usage number.");
  console.log("PASS: authenticated clear removes 106 past runs, protects active/paused/queued/newer runs, preserves messages/cursors/schedules, broadcasts invalidation, and is idempotent.");
  console.log("PASS: live MongoDB storage uses real data + index bytes, the 512 MB capacity, and decreases after history cleanup.");
} finally {
  unsubscribe();
  await app?.close();
  if (mongoose.connection.readyState === 1) {
    assert.equal(mongoose.connection.name, database); assert.match(database, /^orbitsentry_history_[a-f0-9]{14}$/);
    await mongoose.connection.dropDatabase();
  }
  await mongoose.disconnect();
}
