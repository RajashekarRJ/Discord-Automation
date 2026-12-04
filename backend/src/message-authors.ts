import { Account, IndexedMessage } from "./models/domain.js";
import { discordAvatarUrl } from "./discord-avatar.js";
import { decryptCredential } from "./credential-vault.js";
import type { DiscordSession } from "./account-import.js";
import { discordReader, type DiscordReaderFactory } from "./discord-reader.js";
import { messageSchema, parse, type MessageData } from "./scan-engine.js";
import { z } from "zod";
import { messageContentFields, messageContentNeedsRefresh } from "./message-content.js";
import type { Types } from "mongoose";

export function messageAuthorFields(author: MessageData["author"]) {
  return author.id ? { authorId: author.id, authorUsername: author.username, authorAvatarHash: author.avatar ?? null, authorDiscriminator: author.discriminator ?? "0" } : {};
}
export function messageAvatarUrl(message: { authorId?: string | null; authorAvatarHash?: string | null; authorDiscriminator?: string | null }) {
  return message.authorId && /^\d{5,22}$/.test(message.authorId) ? discordAvatarUrl({ id: message.authorId, avatar: message.authorAvatarHash, discriminator: message.authorDiscriminator ?? undefined }) : undefined;
}

/** Refresh identity/rich-content metadata for displayed legacy messages; never rewrite text or scan cursors. */
export function createMessageAuthorEnricher(key?: string, readerFactory?: DiscordReaderFactory) {
  const retryAfter = new Map<string, number>();
  return async (options: { providerChannelId: string; channelIds: Types.ObjectId[]; accountIds: Types.ObjectId[]; messages: { providerMessageId: string; authorId?: string | null; contentVersion?: number | null; attachments?: { url?: string | null }[] | null; embeds?: { imageUrl?: string | null; thumbnailUrl?: string | null }[] | null }[] }) => {
    const missing = options.messages.filter((message) => (!message.authorId || messageContentNeedsRefresh(message)) && /^\d{5,22}$/.test(message.providerMessageId));
    const found = new Map<string, ReturnType<typeof messageAuthorFields> & ReturnType<typeof messageContentFields>>();
    const range = missing.map((message) => message.providerMessageId).sort();
    const cacheKey = `${options.providerChannelId}:${range[0]}:${range.at(-1)}`;
    if (!key || !missing.length || (retryAfter.get(cacheKey) ?? 0) > Date.now()) return found;
    // Bounded cache prevents repeated network failures on every view and unbounded process memory.
    if (retryAfter.size > 2000) retryAfter.clear();
    retryAfter.set(cacheKey, Date.now() + 300000);
    const account = await Account.findOne({ _id: { $in: options.accountIds }, removing: { $ne: true }, status: { $in: ["online", "idle"] }, encryptedCredential: { $exists: true } }).select("+encryptedCredential").lean();
    if (!account?.encryptedCredential) return found;
    try {
      const session = JSON.parse(decryptCredential(account.encryptedCredential, key)) as DiscordSession;
      const checkpoint = async () => {
        if (!await Account.exists({ _id: account._id, removing: { $ne: true }, encryptedCredential: account.encryptedCredential })) throw new Error("Account disconnected.");
      };
      const get = readerFactory ? readerFactory(session, checkpoint) : discordReader(session, checkpoint);
      let cursor = missing.reduce((min, message) => BigInt(message.providerMessageId) < BigInt(min) ? message.providerMessageId : min, missing[0].providerMessageId);
      cursor = (BigInt(cursor) - 1n).toString();
      const wanted = new Set(missing.map((message) => message.providerMessageId));
      for (let page = 0; page < 2 && found.size < wanted.size; page++) {
        const batch = parse(z.array(messageSchema).max(100), await get(`/channels/${options.providerChannelId}/messages?limit=100&after=${cursor}`));
        await checkpoint();
        for (const message of batch) if (wanted.has(message.id)) found.set(message.id, { ...messageAuthorFields(message.author), ...messageContentFields(message) });
        const next = batch.reduce((max, message) => BigInt(message.id) > BigInt(max) ? message.id : max, cursor);
        if (next === cursor || batch.length < 100) break;
        cursor = next;
      }
      if (found.size) await IndexedMessage.bulkWrite([...found].map(([id, fields]) => ({ updateMany: { filter: { channelId: { $in: options.channelIds }, providerMessageId: id }, update: { $set: fields } } })));
    } catch { /* Existing content remains readable when Discord cannot refresh old identities. */ }
    return found;
  };
}
