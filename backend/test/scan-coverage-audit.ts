// Read-only diagnostic: prints counts and dates, never messages or saved credentials.
import mongoose from "mongoose";
import { loadConfig } from "../src/config.js";
import { Account, Channel, IndexedMessage, ScanJob, Server } from "../src/models/domain.js";
import { afterSnowflake, scanWindow, snowflakeTime } from "../src/scan-window.js";
import { decryptCredential } from "../src/credential-vault.js";
import { discordReader, DiscordReadError } from "../src/discord-reader.js";
import type { DiscordSession } from "../src/account-import.js";

const config = loadConfig();
try {
  await mongoose.connect(config.MONGODB_URI, { dbName: config.MONGODB_DB_NAME, autoIndex: false, serverSelectionTimeoutMS: 15000 });
  const window = scanWindow();
  const servers = await Server.find({ active: true }).select("_id accountId").lean();
  const channels = await Channel.find({ serverId: { $in: servers.map(s => s._id) }, present: { $ne: false } })
    .select("serverId providerChannelId channelType restricted restrictedUntil providerLastMessageId messageCursor historyScannedAt historyCheckedAt syncedThroughAt backlog lastProcessedJob").lean();
  const stored = await IndexedMessage.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
    { $match: { channelId: { $in: channels.map(c => c._id) }, sentAt: { $gte: window.since, $lte: window.until } } },
    { $group: { _id: "$channelId", count: { $sum: 1 } } },
  ]);
  const counts = new Map(stored.map(r => [String(r._id), r.count]));
  const logical = new Map<string, typeof channels>();
  for (const channel of channels) { const key = channel.providerChannelId ?? String(channel._id); const group = logical.get(key) ?? []; group.push(channel); logical.set(key, group); }
  const readable = [...logical.values()].filter(group => [0, 5, 10, 11, 12].includes(group[0].channelType ?? 0));
  const empty = readable.filter(group => !group.some(c => counts.has(String(c._id))));
  const recent = (group: typeof channels) => group.some(c => c.providerLastMessageId && snowflakeTime(c.providerLastMessageId) >= window.since.getTime());
  const candidates = empty.filter(recent);
  const jobs = await ScanJob.find().sort({ createdAt: -1 }).limit(6).select("status phase progress messages historyRequests alreadyScanned skipped backlog yields server error windowEndAt").lean();
  console.log(JSON.stringify({
    physicalChannels: channels.length, uniqueChannels: logical.size, readableChannels: readable.length,
    channelsWithRetainedMessages: readable.length - empty.length, emptyChannels: empty.length,
    emptyWithRecentActivity: candidates.length, emptyWithoutRecentActivity: empty.length - candidates.length,
    restrictedEmpty: empty.filter(g => g.every(c => c.restricted)).length,
    neverRead: readable.filter(g => g.every(c => !c.historyScannedAt)).length,
    types: [...new Set(channels.map(c => c.channelType))].map(type => ({ type, count: channels.filter(c => c.channelType === type).length })),
    candidateStates: candidates.slice(0, 5).map(g => g.map(c => ({ channelId: String(c._id), restricted: c.restricted, backlog: c.backlog, lastMessageAt: c.providerLastMessageId ? new Date(snowflakeTime(c.providerLastMessageId)).toISOString() : null,
      cursorAt: c.messageCursor ? new Date(snowflakeTime(c.messageCursor)).toISOString() : null, checkedAt: c.historyCheckedAt, scannedAt: c.historyScannedAt, syncedThroughAt: c.syncedThroughAt }))),
    jobs: jobs.map(({ server, ...job }) => job),
  }, null, 2));
  if (process.argv.includes("--probe")) {
    for (const group of candidates.filter(g => g.some(c => !c.restricted)).slice(0, 3)) {
      const channel = group.find(c => !c.restricted)!;
      const server = servers.find(s => String(s._id) === String(channel.serverId));
      const account = server && await Account.findById(server.accountId).select("+encryptedCredential").lean();
      if (!account?.encryptedCredential || !config.ACCOUNT_ENCRYPTION_KEY || !channel.providerChannelId) continue;
      const session = JSON.parse(decryptCredential(account.encryptedCredential, config.ACCOUNT_ENCRYPTION_KEY)) as DiscordSession;
      try {
        const raw = await discordReader(session, async () => {}) (`/channels/${channel.providerChannelId}/messages?limit=2&after=${afterSnowflake(window.since)}`) as { id?: string; timestamp?: string }[];
        console.log(JSON.stringify({ probeChannel: String(channel._id), returned: raw.length, dates: raw.map(m => m.timestamp) }));
      } catch (error) { console.log(JSON.stringify({ probeChannel: String(channel._id), status: error instanceof DiscordReadError ? error.status : "failed" })); }
    }
  }
} finally { await mongoose.disconnect(); }
