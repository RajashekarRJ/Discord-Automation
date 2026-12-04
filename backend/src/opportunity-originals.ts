import { Types } from "mongoose";
import { Account, Channel, OpportunityOriginal, Server } from "./models/domain.js";
import { messageSchema, type MessageData } from "./scan-engine.js";
import { messageAuthorFields, messageAvatarUrl } from "./message-authors.js";
import { messageContentFields } from "./message-content.js";

export const ORIGINAL_CACHE_MS = 86400000;
export function originalMessageDto(channelId: string, raw: MessageData) {
  const author = messageAuthorFields(raw.author), content = messageContentFields(raw);
  return { id: `original:${channelId}:${raw.id}`, channelId, providerMessageId: raw.id,
    author: raw.author.global_name || raw.author.username, authorId: author.authorId, username: author.authorUsername,
    discriminator: author.authorDiscriminator, avatarUrl: messageAvatarUrl(author), text: raw.content, time: raw.timestamp,
    ...content, editedAt: content.editedAt?.toISOString() };
}
export function originalCacheWrite(accountId: string | Types.ObjectId, providerChannelId: string, raw: MessageData, activityId?: string, now = new Date()) {
  return { updateOne: { filter: { _id: raw.id }, update: {
    $set: { providerChannelId, raw: messageSchema.parse(raw), activityId: activityId ?? raw.id, capturedAt: now, expiresAt: new Date(now.getTime() + ORIGINAL_CACHE_MS) },
    $unset: { message: 1 },
    $addToSet: { accountIds: new Types.ObjectId(String(accountId)) },
  }, upsert: true } };
}
/** All cache reads check expiry themselves; MongoDB's asynchronous TTL sweep is not an access check. */
export async function cachedOriginal(messageId: string, providerChannelId?: string | null) {
  const row = await OpportunityOriginal.findOne({ _id: messageId, ...(providerChannelId ? { providerChannelId } : {}), expiresAt: { $gt: new Date() } }).lean();
  const message = row && cachedOriginalDto(row, "");
  return row && message ? { message, expiresAt: row.expiresAt } : null;
}
export function cachedOriginalDto(row: { _id?: string | null; raw?: unknown; message?: unknown }, channelId: string) {
  if (!row._id) return null;
  const parsed = messageSchema.safeParse(row.raw);
  if (parsed.success && parsed.data.id === row._id) return originalMessageDto(channelId, parsed.data);
  const message = row.message as ReturnType<typeof originalMessageDto> | undefined;
  return message?.providerMessageId === row._id && typeof message.text === "string" && typeof message.author === "string" && Number.isFinite(Date.parse(message.time))
    ? { ...message, id: `original:${channelId}:${row._id}`, channelId } : null;
}
export async function cacheOpportunityDto(accountId: Types.ObjectId, providerChannelId: string, message: ReturnType<typeof originalMessageDto>, activityId?: string) {
  const now = new Date(), expiresAt = new Date(now.getTime() + ORIGINAL_CACHE_MS);
  await OpportunityOriginal.updateOne({ _id: message.providerMessageId }, {
    $set: { providerChannelId, message, activityId: activityId ?? message.providerMessageId, capturedAt: now, expiresAt },
    $unset: { raw: 1 }, $addToSet: { accountIds: accountId },
  }, { upsert: true });
  return expiresAt;
}
export async function originalSourceAllowed(channelId: string) {
  const channel = await Channel.findOne({ _id: channelId, present: { $ne: false }, restricted: { $ne: true } }).lean();
  if (!channel) return null;
  const server = await Server.findOne({ _id: channel.serverId, active: true }).select("accountId").lean();
  if (!server || !await Account.exists({ _id: server.accountId, removing: { $ne: true } })) return null;
  if (channel.parentProviderChannelId && !await Channel.exists({ serverId: channel.serverId, providerChannelId: channel.parentProviderChannelId, present: { $ne: false }, restricted: { $ne: true } })) return null;
  return { channel, accountId: server.accountId };
}
export async function removeAccountOriginals(accountId: string) {
  if (!Types.ObjectId.isValid(accountId)) return;
  await OpportunityOriginal.updateMany({ accountIds: accountId }, { $pull: { accountIds: new Types.ObjectId(accountId) } });
  await OpportunityOriginal.deleteMany({ accountIds: { $size: 0 } });
}
