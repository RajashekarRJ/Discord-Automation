// Read-only targeted diagnosis. Never prints credentials, authors, or message content.
import mongoose from "mongoose";
import { loadConfig } from "../src/config.js";
import { Account, Channel, IndexedMessage, ScanJob, Server } from "../src/models/domain.js";
import { decryptCredential } from "../src/credential-vault.js";
import { discordReader, DiscordReadError } from "../src/discord-reader.js";
import { afterSnowflake, scanWindow, snowflakeTime } from "../src/scan-window.js";
import type { DiscordSession } from "../src/account-import.js";
import { messageSchema } from "../src/scan-engine.js";

const config = loadConfig();
try {
  await mongoose.connect(config.MONGODB_URI, { dbName: config.MONGODB_DB_NAME, autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 15000, maxPoolSize: 3 });
  const window = scanWindow();
  const stats = await mongoose.connection.db!.stats();
  console.log(JSON.stringify({ now: window.until, databaseDataMiB: stats.dataSize / 1048576, databaseIndexesMiB: stats.indexSize / 1048576 }));
  const servers = await Server.find({ active: true, name: { $regex: process.argv[2] ?? "elifer", $options: "i" } }).lean();
  for (const server of servers.slice(0, 2)) {
    const account = await Account.findById(server.accountId).select("+encryptedCredential").lean();
    if (!account?.encryptedCredential || !config.ACCOUNT_ENCRYPTION_KEY) continue;
    const session = JSON.parse(decryptCredential(account.encryptedCredential, config.ACCOUNT_ENCRYPTION_KEY)) as DiscordSession;
    const get = discordReader(session, async () => {});
    const channels = await Channel.find({ serverId: server._id, ...(process.argv[3] ? { name: process.argv[3] } : { channelType: { $in: [0, 5, 10, 11, 12] } }) }).sort({ providerLastMessageId: -1 }).limit(3).lean();
    console.log(JSON.stringify({ server: server.name, accountStatus: account.status, channels: channels.length, jobs: await ScanJob.find({ accountId: account._id, active: true }).select("status progress phase error").lean() }));
    for (const channel of channels.slice(0, 3)) {
      const count = await IndexedMessage.countDocuments({ channelId: channel._id, sentAt: { $gte: window.since } });
      console.log(JSON.stringify({ channelId: channel._id, channel: channel.name, count, restricted: channel.restricted, restrictedUntil: channel.restrictedUntil,
        scanned: channel.historyScannedAt, checked: channel.historyCheckedAt, through: channel.syncedThroughAt, error: channel.historyError,
        lastMessageAt: channel.providerLastMessageId ? new Date(snowflakeTime(channel.providerLastMessageId)) : null,
        cursorAt: channel.messageCursor ? new Date(snowflakeTime(channel.messageCursor)) : null }));
      for (const mode of ["recent", "latest", "before"]) {
        try {
          const raw = await get(`/channels/${channel.providerChannelId}/messages?limit=3${mode === "recent" ? `&after=${afterSnowflake(window.since)}` : mode === "before" ? `&before=${(BigInt(afterSnowflake(new Date(window.until.getTime() + 1))) + 1n).toString()}` : ""}`) as { id: string; timestamp: string }[];
          console.log(JSON.stringify({ channel: channel.name, mode, returned: raw.length, dates: raw.map(message => message.timestamp), invalidFields: raw.flatMap(message => { const result = messageSchema.safeParse(message); return result.success ? [] : result.error.issues.map(issue => issue.path.join(".")); }) }));
        } catch (error) { console.log(JSON.stringify({ channel: channel.name, mode, status: error instanceof DiscordReadError ? error.status : "failed" })); }
      }
    }
  }
} finally { await mongoose.disconnect(); }
