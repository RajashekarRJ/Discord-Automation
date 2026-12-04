// Explicit live read-only Discord check: saves recent pages locally, never sends Discord messages.
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { loadConfig } from "../src/config.js";
import { Channel, IndexedMessage, Server } from "../src/models/domain.js";
import { createChannelHistory } from "../src/channel-history.js";
import { loadMessagePage } from "../src/message-pages.js";
import { scanWindow } from "../src/scan-window.js";
import { serverMemberships } from "../src/server-catalog.js";

const config = loadConfig();
const history = createChannelHistory(config.ACCOUNT_ENCRYPTION_KEY);
try {
  await mongoose.connect(config.MONGODB_URI, { dbName: config.MONGODB_DB_NAME, autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 15000, maxPoolSize: 3, monitorCommands: true });
  const operations = new Map<number, { command: string; start: number }>();
  mongoose.connection.getClient().on("commandStarted", event => { operations.set(event.requestId, { command: event.commandName, start: Date.now() }); });
  mongoose.connection.getClient().on("commandSucceeded", event => { const operation = operations.get(event.requestId); if (operation && Date.now() - operation.start > 500) console.log(JSON.stringify({ slowDatabaseCommand: operation.command, elapsedMs: Date.now() - operation.start })); operations.delete(event.requestId); });
  const server = await Server.findOne({ active: true, name: { $regex: process.argv[2] ?? "Freelance Jobs", $options: "i" } }).lean();
  assert.ok(server, "Test server must already be connected.");
  const memberships = await serverMemberships(String(server._id));
  const channels = await Channel.find({ serverId: server._id, present: { $ne: false }, restricted: { $ne: true }, name: { $regex: "chat|servers-above-100", $options: "i" } }).sort({ providerLastMessageId: -1 }).limit(2).lean();
  assert.ok(channels.length);
  for (const channel of channels) {
    const records = await Channel.find({ serverId: { $in: memberships.map(member => member._id) }, present: { $ne: false }, restricted: { $ne: true }, providerChannelId: channel.providerChannelId }).select("_id serverId").lean();
    const sources = records.map(source => ({ ...source, accountId: memberships.find(member => String(member._id) === String(source.serverId))!.accountId }));
    const ids = sources.map(source => source._id);
    const before = await IndexedMessage.countDocuments({ channelId: { $in: ids }, sentAt: { $gte: scanWindow().since } });
    const start = Date.now();
    const sync = await history.refresh({ providerChannelId: channel.providerChannelId!, sources, accountIds: memberships.map(member => member.accountId), limit: 100 });
    const page = await loadMessagePage(ids, { limit: 100 });
    console.log(JSON.stringify({ channel: channel.name, before, loaded: page.messages.length, checked: sync.checked, hasMore: sync.hasMore || page.pagination.hasMore,
      error: sync.error, elapsedMs: Date.now() - start, oldest: page.messages[0]?.sentAt, newest: page.messages.at(-1)?.sentAt }));
    assert.ok(page.messages.length, "Recent accessible Discord messages must appear after opening the channel.");
    assert.equal(sync.error, undefined);
  }
} finally { await history.close(); await mongoose.disconnect(); }
