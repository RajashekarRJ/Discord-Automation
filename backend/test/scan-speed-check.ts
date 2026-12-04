// Real MongoDB regression for large, mostly unchanged incremental scans.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { loadConfig } from "../src/config.js";
import { Account, Channel, IndexedMessage, ScanJob, Server } from "../src/models/domain.js";
import { afterSnowflake } from "../src/scan-window.js";
import { runScanWorkflow } from "../src/scan-workflow.js";

const database = `orbitsentry_speed_${randomUUID().replaceAll("-", "").slice(0, 14)}`;
const config = loadConfig();
const channelCount = Number(process.env.SCAN_SPEED_CHANNELS ?? 881);
assert.ok(Number.isInteger(channelCount) && channelCount >= 10 && channelCount <= 2000);
const baseline = process.env.SCAN_SPEED_BASELINE === "true";
let commands = 0;
const calls: string[] = [];
let tracking = false;
try {
  await mongoose.connect(config.MONGODB_URI, { dbName: database, monitorCommands: true, serverSelectionTimeoutMS: 15000 });
  mongoose.connection.getClient().on("commandStarted", () => { if (tracking) commands++; });
  await Promise.all([Account.init(), Server.init(), Channel.init(), ScanJob.init(), IndexedMessage.init()]);
  const account = await Account.create({ alias: "Speed fixture", identifier: "test" });
  const server = await Server.create({ accountId: account._id, name: "Speed fixture", providerGuildId: "10001" });
  const until = new Date();
  const cursor = (BigInt(afterSnowflake(new Date(until.getTime() - 60000))) + 1n).toString();
  await Channel.insertMany(Array.from({ length: channelCount }, (_, index) => ({
    serverId: server._id, providerChannelId: String(20000 + index), name: `channel-${index}`, channelType: 0,
    present: true, messageCursor: cursor, providerLastMessageId: index === 0 ? null : cursor,
    ...(index === 1 ? { restricted: true, restrictedUntil: new Date(Date.now() + 3600000) } : {}),
  })));
  const cachedChannel = await Channel.findOne({ providerChannelId: "20003" }).lean();
  await IndexedMessage.create({ channelId: cachedChannel!._id, providerMessageId: cursor, author: "test", text: "Retained cached message", sentAt: new Date(until.getTime() - 60000) });
  const run = async (newMessage?: { id: string; timestamp: string; content: string; author: { username: string } }) => {
    const job = await ScanJob.create({ accountId: account._id, guildsComplete: true, mapComplete: true, refreshMembership: false,
      windowEndAt: new Date(), servers: 1, mappedServers: 1, mappedChannels: channelCount });
    commands = 0; calls.length = 0;
    const start = performance.now(); tracking = true;
    const result = await runScanWorkflow({ jobId: String(job._id), accountId: String(account._id), pageSize: 50, pagesPerChannel: 5, discoverySeconds: 3600,
      checkpoint: async () => { assert.ok(await ScanJob.exists({ _id: job._id, active: true })); assert.ok(await Account.exists({ _id: account._id })); },
      saveJob: async (patch) => { await ScanJob.updateOne({ _id: job._id }, { $set: patch }); },
      get: async (path) => { calls.push(path); assert.ok(newMessage); return [newMessage]; },
    });
    tracking = false;
    const measurement = { channels: channelCount, elapsedMs: Math.round(performance.now() - start), databaseCommands: commands, historyRequests: calls.length };
    await ScanJob.updateOne({ _id: job._id }, { $set: { active: false, status: "completed" } });
    return { result, measurement, job };
  };
  const unchanged = await run();
  assert.equal(unchanged.result.alreadyScanned, channelCount);
  assert.equal(unchanged.result.historyRequests, 0);
  assert.equal(unchanged.result.backlog, 0);
  assert.equal(unchanged.result.channels, 1);
  assert.equal(await IndexedMessage.countDocuments(), 1);
  assert.equal(await Channel.countDocuments({ lastProcessedJob: String(unchanged.job._id) }), channelCount);
  console.log(`${baseline ? "BASELINE" : "PASS"}: unchanged scan ${JSON.stringify(unchanged.measurement)}`);
  if (!baseline) {
    assert.ok(unchanged.measurement.databaseCommands < 100, "Unchanged channels must use bounded batches instead of per-channel database round trips.");
    const timestamp = new Date(Date.now() - 1000).toISOString();
    const next = { id: (BigInt(afterSnowflake(new Date(timestamp))) + 1n).toString(), timestamp, content: "new fixture message", author: { username: "test" } };
    await Channel.updateOne({ providerChannelId: "20002" }, { $set: { providerLastMessageId: next.id } });
    const changed = await run(next);
    assert.equal(changed.result.messages, 1);
    assert.equal(changed.result.historyRequests, 1);
    assert.equal(changed.result.alreadyScanned, channelCount - 1);
    assert.ok(calls[0].includes(`after=${cursor}`));
    assert.equal(await IndexedMessage.countDocuments(), 2);
    assert.ok(changed.measurement.databaseCommands < 140);
    console.log(`PASS: one changed channel ${JSON.stringify(changed.measurement)}`);
    // Stop between unchanged batches and resume the same durable job.
    const interrupted = await ScanJob.create({ accountId: account._id, guildsComplete: true, mapComplete: true,
      windowEndAt: new Date(), servers: 1, mappedServers: 1, mappedChannels: channelCount });
    let checkpoints = 0;
    const options = { jobId: String(interrupted._id), accountId: String(account._id), pageSize: 50, pagesPerChannel: 5, discoverySeconds: 3600,
      checkpoint: async () => {}, saveJob: async (patch: Record<string, unknown>) => { await ScanJob.updateOne({ _id: interrupted._id }, { $set: patch }); },
      get: async (_path: string): Promise<unknown> => { throw new Error("Unchanged channels must not download history."); },
    };
    if (channelCount > 100) {
      await assert.rejects(runScanWorkflow({ ...options, checkpoint: async () => { if (++checkpoints === 2) throw new Error("Synthetic pause between batches."); } }), /Synthetic pause/);
      assert.equal(await Channel.countDocuments({ lastProcessedJob: String(interrupted._id) }), 100);
      const resumed = await runScanWorkflow(options);
      assert.equal(resumed.alreadyScanned, channelCount);
      assert.equal(resumed.historyRequests, 0);
      assert.equal(await Channel.countDocuments({ lastProcessedJob: String(interrupted._id) }), channelCount);
      console.log("PASS: unchanged batches preserve cached history and resume without repeating the committed batch.");
    }
  }
} finally {
  tracking = false;
  if (mongoose.connection.readyState === 1) {
    assert.equal(mongoose.connection.name, database);
    assert.match(database, /^orbitsentry_speed_[a-f0-9]{14}$/);
    await mongoose.connection.dropDatabase();
  }
  await mongoose.disconnect();
}
