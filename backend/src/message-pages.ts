import { z } from "zod";
import type { PipelineStage, Types } from "mongoose";
import { IndexedMessage } from "./models/domain.js";
import { scanWindow } from "./scan-window.js";

const cursor = z.string().regex(/^\d{13}:\d{5,22}$/);
export const messagePageQuery = z.object({ limit: z.coerce.number().int().min(1).max(200).default(100), before: cursor.optional(), after: cursor.optional(), until: z.iso.datetime().optional(), source: z.literal("discord").optional(), messageId: z.string().regex(/^\d{5,22}$/).optional() })
  .strict().refine((query) => !(query.before && query.after) && (!query.messageId || query.source === "discord" && !query.before && !query.after));
export type MessagePageQuery = z.infer<typeof messagePageQuery>;
const messageCursor = (message: { sentAt: Date; providerMessageId: string }) => `${message.sentAt.getTime()}:${message.providerMessageId}`;

/** Page compact deduplicated keys before reading bodies, so busy channels do not hit the free-tier sort-memory limit. */
export async function loadMessagePage(channelIds: Types.ObjectId[], query: MessagePageQuery) {
  const window = scanWindow();
  const until = query.until ? new Date(Math.min(Date.parse(query.until), window.until.getTime())) : window.until;
  const newer = !!query.after;
  const value = query.after ?? query.before;
  const [millis, id] = value?.split(":") ?? [];
  const date = value ? new Date(Number(millis)) : undefined;
  const comparison = newer ? "$gt" : "$lt";
  const order = newer ? 1 : -1;
  const pipeline: PipelineStage[] = [
    { $match: { channelId: { $in: channelIds }, sentAt: { $gte: window.since, $lte: until } } },
    { $project: { providerMessageId: 1, sentAt: 1, contentVersion: 1, authorId: 1, updatedAt: 1 } },
    { $group: { _id: "$providerMessageId", sentAt: { $max: "$sentAt" }, representative: { $max: {
      version: { $ifNull: ["$contentVersion", 0] }, author: { $ifNull: ["$authorId", ""] }, updatedAt: "$updatedAt", id: "$_id",
    } } } },
    ...(date ? [{ $match: { $or: [{ sentAt: { [comparison]: date } }, { sentAt: date, _id: { [comparison]: id } }] } } as PipelineStage] : []),
    { $sort: { sentAt: order, _id: order } }, { $limit: query.limit + 1 },
  ];
  const keys = await IndexedMessage.aggregate<{ _id: string; sentAt: Date; representative: { id: Types.ObjectId } }>(pipeline).allowDiskUse(true);
  const hasMore = keys.length > query.limit;
  const selected = keys.slice(0, query.limit);
  const records = await IndexedMessage.find({ _id: { $in: selected.map((key) => key.representative.id) } }).lean();
  const byId = new Map(records.map((message) => [String(message._id), message]));
  const messages = selected.flatMap((key) => { const message = byId.get(String(key.representative.id)); return message ? [message] : []; });
  if (!newer) messages.reverse();
  const oldestCursor = messages.length ? messageCursor(messages[0]) : null;
  const newestCursor = messages.length ? messageCursor(messages[messages.length - 1]) : null;
  return { messages, pagination: { direction: newer ? "newer" as const : "older" as const, hasMore,
    nextCursor: hasMore ? (newer ? newestCursor : oldestCursor) : null, oldestCursor, newestCursor,
    windowStartAt: window.since.toISOString(), windowEndAt: until.toISOString() } };
}
