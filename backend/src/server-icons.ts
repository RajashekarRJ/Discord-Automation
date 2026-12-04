import { Account, Server } from "./models/domain.js";
import { decryptCredential } from "./credential-vault.js";
import type { DiscordSession } from "./account-import.js";
import { discordReader, type DiscordReaderFactory } from "./discord-reader.js";
import { discoverGuilds } from "./scan-engine.js";

/** Backfill saved server icons using guild metadata only, without scanning any channel. */
export function createServerIconRefresher(key: string | undefined, readerFactory?: DiscordReaderFactory) {
  let current: Promise<void> | undefined;
  let closed = false;
  const retryAfter = new Map<string, number>();
  async function refresh() {
    if (!key) return;
    const missing = await Server.find({ active: true, providerGuildId: { $exists: true }, iconHash: { $exists: false } }).select("accountId providerGuildId").lean();
    const ids = [...new Map(missing.map((server) => [String(server.accountId), server.accountId])).entries()];
    for (const [id, accountId] of ids) {
      if (closed) break;
      if ((retryAfter.get(id) ?? 0) > Date.now()) continue;
      retryAfter.set(id, Date.now() + 300000);
      try {
        const account = await Account.findOne({ _id: accountId, removing: { $ne: true }, status: { $in: ["online", "idle"] } }).select("+encryptedCredential").lean();
        if (!account?.encryptedCredential) continue;
        const session = JSON.parse(decryptCredential(account.encryptedCredential, key)) as DiscordSession;
        const checkpoint = async () => {
          if (closed) throw new Error("Profile refresh stopped.");
          if (!await Account.exists({ _id: accountId, removing: { $ne: true }, encryptedCredential: account.encryptedCredential })) throw new Error("Connection changed.");
        };
        const get = readerFactory ? readerFactory(session, checkpoint) : discordReader(session, checkpoint);
        const guilds = await discoverGuilds(get, checkpoint);
        const wanted = new Set(missing.filter((server) => String(server.accountId) === id).map((server) => server.providerGuildId));
        await checkpoint();
        const updates = guilds.filter((guild) => wanted.has(guild.id)).map((guild) => ({ updateOne: {
          filter: { accountId, providerGuildId: guild.id, iconHash: { $exists: false } },
          update: { $set: { iconHash: guild.icon ?? null } },
        } }));
        if (updates.length) await Server.bulkWrite(updates);
      } catch { /* Preserve the server list and saved connection when metadata is unavailable. */ }
    }
  }
  return Object.assign(async () => {
    if (!closed) current ??= refresh().finally(() => { current = undefined; });
    await current;
  }, { close: async () => { closed = true; await current; } });
}
