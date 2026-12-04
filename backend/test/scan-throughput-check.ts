// Disposable MongoDB + controlled message reads. Exercises the changed storage/skip path directly.
import mongoose from "mongoose";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { loadConfig } from "../src/config.js";
import { connectOpportunityTestDb } from "./opportunities-test-db.js";
import { Account, Channel, IndexedMessage, ScanJob, Server } from "../src/models/domain.js";
import { runScanWorkflow } from "../src/scan-workflow.js";
import { afterSnowflake, scanWindow } from "../src/scan-window.js";
const database = `orbitsentry_speed_${randomUUID().replaceAll("-", "").slice(0, 14)}`, config = loadConfig();
const originalBulk = Channel.bulkWrite;
try {
  await connectOpportunityTestDb(config, database);
  const account = await Account.create({ alias: "Throughput fixture", identifier: "fixture", status: "online" });
  const server = await Server.create({ accountId: account._id, providerGuildId: "10001", name: "Fixture", active: true });
  const cursor = afterSnowflake(new Date(Date.now() - 3600000));
  const quiet = await Channel.insertMany(Array.from({ length: 510 }, (_, index) => ({ serverId: server._id, providerChannelId: String(100000 + index), name: `unchanged-${index}`, channelType: 0, messageCursor: cursor, providerLastMessageId: cursor, historyScannedAt: new Date() })));
  const stamp = new Date(Date.now() - 60000);
  const messages = [0, 1].map(index => ({ id: (BigInt(afterSnowflake(stamp)) + BigInt(index + 1)).toString(), timestamp: stamp.toISOString(), content: `New message ${index}`, author: { id: "123456", username: "fixture" } }));
  const active = await Channel.insertMany(messages.map((message, index) => ({ serverId: server._id, providerChannelId: String(200000 + index), name: `active-${index}`, channelType: 0, messageCursor: cursor, providerLastMessageId: message.id, historyScannedAt: new Date() })));
  const reads: string[] = [], batches: number[] = [];
  Channel.bulkWrite = function(this: typeof Channel, ...args: Parameters<typeof Channel.bulkWrite>) { batches.push(args[0].length); return originalBulk.apply(this, args); } as typeof Channel.bulkWrite;
  async function run() {
    const window = scanWindow();
    const job = await ScanJob.create({ accountId: account._id, guildsComplete: true, mapComplete: true, refreshMembership: false, windowStartAt: window.since, windowEndAt: window.until });
    const result = await runScanWorkflow({ jobId: String(job._id), accountId: String(account._id), pageSize: 100, pagesPerChannel: 5, discoverySeconds: 3600,
      checkpoint: async () => {}, saveJob: async patch => { await ScanJob.updateOne({ _id: job._id }, { $set: patch }); },
      get: async path => { reads.push(path); const url = new URL(path, "https://discord.com"), channel = active.find(item => url.pathname.includes(`/${item.providerChannelId}/`)); assert.ok(channel); const message = messages[active.indexOf(channel)]; return BigInt(message.id) > BigInt(url.searchParams.get("after")!) ? [message] : []; },
    });
    await ScanJob.updateOne({ _id: job._id }, { $set: { active: false, status: "completed" } });
    return result;
  }
  const first = await run();
  assert.equal(first.historyRequests, 2); assert.equal(first.messages, 2); assert.equal(first.alreadyScanned, quiet.length); assert.equal(await IndexedMessage.countDocuments(), 2);
  assert.deepEqual(batches, [500, 10]);
  assert.ok((await Channel.find({ _id: { $in: active.map(channel => channel._id) } }).lean()).every(channel => channel.backlog === false && channel.syncedThroughAt));
  const before = reads.length; batches.length = 0;
  const second = await run();
  assert.equal(second.historyRequests, 0); assert.equal(second.alreadyScanned, 512); assert.equal(reads.length, before); assert.equal(await IndexedMessage.countDocuments(), 2);
  assert.deepEqual(batches, [500, 12]);
  console.log("PASS: 510 unchanged channels require zero Discord reads and only two batch writes; two changed channels save messages/cursors; the next scan skips all 512 channels without duplicate messages.");
} finally {
  Channel.bulkWrite = originalBulk;
  if (mongoose.connection.readyState === 1) { assert.equal(mongoose.connection.name, database); assert.match(database, /^orbitsentry_speed_[a-f0-9]{14}$/); await mongoose.connection.dropDatabase(); }
  await mongoose.disconnect();
}
