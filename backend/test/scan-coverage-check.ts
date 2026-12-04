// Real MongoDB regression; all Discord pages are controlled, and only this disposable database is removed.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { loadConfig } from "../src/config.js";
import { Account, Channel, IndexedMessage, ScanJob, Server } from "../src/models/domain.js";
import { runScanWorkflow } from "../src/scan-workflow.js";
import { afterSnowflake, scanWindow } from "../src/scan-window.js";
import { DiscordReadError } from "../src/discord-reader.js";

const database = `orbitsentry_coverage_${randomUUID().replaceAll("-", "").slice(0, 14)}`;
const config = loadConfig();
const stamp = Date.now() - 60000;
const message = (offset: number) => ({ id: (BigInt(afterSnowflake(new Date(stamp + offset))) + 1n).toString(),
  timestamp: new Date(stamp + offset).toISOString(), content: `Synthetic message ${offset}`, author: { username: "coverage-test" } });
const history = { "20001": [message(1), message(2)], "20002": [message(3)], "20003": [message(4)], "20004": [message(5)] };
let failing = true;
let failureStartedAt = 0;
const calls: string[] = [];
try {
  await mongoose.connect(config.MONGODB_URI, { dbName: database, serverSelectionTimeoutMS: 15000, maxPoolSize: 3, autoIndex: false, autoCreate: false });
  await Promise.all([IndexedMessage.createIndexes(), ScanJob.createIndexes()]);
  const account = await Account.create({ alias: "Coverage fixture", identifier: "synthetic", autoScanEnabled: false });
  const server = await Server.create({ accountId: account._id, providerGuildId: "10001", name: "Coverage fixture" });
  const channels = await Channel.insertMany([
    { serverId: server._id, name: "temporarily-failing", channelType: 0, providerChannelId: "20001", providerLastMessageId: history["20001"][1].id,
      messageCursor: history["20001"][0].id, historyScannedAt: new Date(stamp), syncedThroughAt: new Date(stamp), backlog: true },
    { serverId: server._id, name: "never-read", channelType: 0, providerChannelId: "20002", providerLastMessageId: history["20002"][0].id },
    { serverId: server._id, name: "after-failure", channelType: 0, providerChannelId: "20003", providerLastMessageId: history["20003"][0].id, historyScannedAt: new Date(stamp) },
    { serverId: server._id, name: "legacy-scan-marker-without-page", channelType: 0, providerChannelId: "20004", providerLastMessageId: history["20004"][0].id,
      historyScannedAt: new Date(), syncedThroughAt: new Date(Date.now() + 10000) },
  ]);
  const unavailableActors = await Account.insertMany(["inactive-server", "removed-channel", "denied-channel"].map(alias => ({ alias, identifier: alias, autoScanEnabled: false })));
  for (const [index, actor] of unavailableActors.entries()) {
    const unavailable = await Server.create({ accountId: actor._id, providerGuildId: "10001", name: actor.alias, active: index !== 0 });
    const source = await Channel.create({ serverId: unavailable._id, providerChannelId: "20002", name: "unavailable-copy", channelType: 0,
      messageCursor: history["20002"][0].id, syncedThroughAt: new Date(Date.now() + 10000), present: index !== 1, restricted: index === 2 });
    await IndexedMessage.create({ channelId: source._id, providerMessageId: history["20002"][0].id, author: "coverage-test", text: "Not available to the message page", sentAt: new Date(history["20002"][0].timestamp) });
  }
  await IndexedMessage.create({ channelId: channels[0]._id, providerMessageId: history["20001"][0].id, author: "coverage-test", text: "Keep saved page", sentAt: new Date(history["20001"][0].timestamp) });
  const run = async () => {
    const job = await ScanJob.create({ accountId: account._id, guildsComplete: true, mapComplete: true, refreshMembership: false, windowEndAt: new Date(), servers: 1, mappedChannels: 4 });
    const result = await runScanWorkflow({ jobId: String(job._id), accountId: String(account._id), pageSize: 50, pagesPerChannel: 5, discoverySeconds: 3600,
      checkpoint: async () => {}, saveJob: async patch => { await ScanJob.updateOne({ _id: job._id }, { $set: patch }); },
      get: async path => {
        calls.push(path);
        const url = new URL(path, "https://discord.com");
        const id = url.pathname.split("/")[2] as keyof typeof history;
        if (id === "20001" && failing) { failureStartedAt = Date.now(); throw new DiscordReadError(502, "Discord returned an invalid scan response."); }
        return history[id].filter(m => BigInt(m.id) > BigInt(url.searchParams.get("after")!)).slice(0, Number(url.searchParams.get("limit"))).reverse();
      },
    });
    await ScanJob.updateOne({ _id: job._id }, { $set: { active: false, status: "completed" } });
    return result;
  };
  const first = await run();
  assert.equal(first.messages, 3); assert.equal(first.backlog, 1);
  assert.ok(calls[0].startsWith("/channels/20002/"), "Recent never-read channels are prioritized.");
  assert.ok(calls.findIndex(p => p.startsWith("/channels/20003/")) > calls.findIndex(p => p.startsWith("/channels/20001/")), "Channels after a malformed response still run.");
  assert.equal(await IndexedMessage.countDocuments({ channelId: { $in: channels.map(channel => channel._id) } }), 4);
  const failed = await Channel.findById(channels[0]._id).lean();
  assert.equal(failed?.messageCursor, history["20001"][0].id);
  assert.equal(failed?.syncedThroughAt?.getTime(), stamp);
  assert.equal(failed?.backlog, true); assert.equal(failed?.restricted, false);
  assert.ok(failed?.historyRetryAt && failed.historyRetryAt.getTime() >= failureStartedAt + 30000);
  const legacyCall = calls.find(p => p.startsWith("/channels/20004/"))!;
  assert.ok(BigInt(new URL(legacyCall, "https://discord.com").searchParams.get("after")!) < BigInt(history["20004"][0].id), "A wall-clock scan marker must not skip unsaved messages.");
  console.log("PASS: temporary failures do not block later channels, saved cursors are preserved, recent unread channels run first, and legacy timestamp markers cannot skip messages.");
  calls.length = 0;
  // A slow free-tier test run may outlast the real 30-second retry window.
  await Channel.updateOne({ _id: channels[0]._id }, { $set: { historyRetryAt: new Date(Date.now() + 3600000) } });
  await run();
  assert.equal(calls.length, 0, "A deferred channel respects its retry cooldown; unchanged completed channels are not fetched again.");
  assert.equal(await IndexedMessage.countDocuments({ channelId: { $in: channels.map(channel => channel._id) } }), 4);
  failing = false;
  await Channel.updateOne({ _id: channels[0]._id }, { $set: { historyRetryAt: new Date(0) } });
  const recovered = await run();
  assert.equal(recovered.messages, 1); assert.equal(recovered.backlog, 0);
  assert.equal(calls.length, 1); assert.ok(calls[0].includes(`after=${history["20001"][0].id}`));
  const saved = await Channel.findById(channels[0]._id).lean();
  assert.equal(saved?.messageCursor, history["20001"][1].id);
  assert.equal(saved?.historyError, undefined); assert.equal(saved?.historyRetryAt, undefined); assert.equal(saved?.historyFailures, 0);
  assert.equal(await IndexedMessage.countDocuments({ channelId: { $in: channels.map(channel => channel._id) } }), 5);
  assert.equal(await IndexedMessage.countDocuments({ sentAt: { $lt: scanWindow().since } }), 0);
  console.log("PASS: cooldown avoids repeated failed reads, retry resumes after the exact committed message, errors clear on success, and only 24-hour history is stored.");
} finally {
  if (mongoose.connection.readyState === 1) {
    assert.equal(mongoose.connection.name, database); assert.match(database, /^orbitsentry_coverage_[a-f0-9]{14}$/);
    await mongoose.connection.dropDatabase();
  }
  await mongoose.disconnect();
}
