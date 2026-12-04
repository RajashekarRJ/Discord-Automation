import { z } from "zod";
import type { InferSchemaType, PipelineStage, Types } from "mongoose";
import { Channel, IndexedMessage, OpportunityForum, OpportunityOriginal, Server } from "./models/domain.js";
import { cachedOriginalDto } from "./opportunity-originals.js";
import { readableScope } from "./insights.js";
import { scanWindow } from "./scan-window.js";
import { classifyOpportunity, OPPORTUNITY_VERSION, opportunityCommercialHint, opportunityText } from "./opportunity-rules.js";
import { messageAvatarUrl } from "./message-authors.js";
import { discordServerIconUrl } from "./discord-avatar.js";
import { withoutDeniedForumChildren } from "./server-catalog.js";

export const opportunityQuery = z.object({
  kind: z.enum(["all", "paid-project", "revenue-project"]).default("all"), q: z.string().trim().max(100).default(""),
  serverId: z.string().regex(/^[a-f\d]{24}$/i).optional(), limit: z.coerce.number().int().min(1).max(50).default(25),
  before: z.string().regex(/^\d{13}:message:[a-f\d]{5,24}$/i).optional(), until: z.iso.datetime().optional(),
}).strict();
type Query = z.infer<typeof opportunityQuery>;
type ForumRecord = InferSchemaType<typeof OpportunityForum.schema> & { channel: { _id: Types.ObjectId; serverId: Types.ObjectId; name: string; providerChannelId?: string | null } };
type Item = ReturnType<typeof opportunityDto> & { source: "retained" | "forum"; sortAt: string; contentCached?: boolean; contentExpiresAt?: string };
const cursorOf = (item: Item) => `${Date.parse(item.sortAt)}:${item.id}`;
const compare = (a: Item, b: Item) => Date.parse(b.sortAt) - Date.parse(a.sortAt) || b.id.localeCompare(a.id);
const cursorMatch = (value?: string) => {
  if (!value) return {};
  const [ms, ...key] = value.split(":");
  return { $or: [{ sentAt: { $lt: new Date(Number(ms)) } }, { sentAt: new Date(Number(ms)), _id: { $lt: key.join(":") } }] };
};

/** Merge recent messages and forum classifications, hydrating saved originals from the 24-hour cache. */
export async function loadOpportunities(query: Query) {
  const scope = await readableScope({ serverId: query.serverId }, true), window = scanWindow();
  const until = query.until ? new Date(Math.min(Date.parse(query.until), window.until.getTime())) : window.until;
  const literal = query.q ? new RegExp(query.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") : undefined;
  const data: Item[] = [];
  let frontier = query.before, remaining = false;
  // Bounded candidate batches advance a shared cursor even on pages with no matches.
  for (let batch = 0; batch < 5 && scope.channels.length; batch++) {
    const fields = ["text", "embeds.title", "embeds.description", "embeds.fields.name", "embeds.fields.value"];
    const pipeline: PipelineStage[] = [
      { $match: { channelId: { $in: scope.channels.map(channel => channel._id) }, sentAt: { $gte: window.since, $lte: until },
        $or: fields.map(field => ({ [field]: opportunityCommercialHint })) } },
      { $project: { sentAt: 1, representative: { version: { $ifNull: ["$contentVersion", 0] }, updatedAt: "$updatedAt", id: "$_id" }, key: { $concat: ["message:", "$providerMessageId"] } } },
      { $group: { _id: "$key", sentAt: { $max: "$sentAt" }, representative: { $max: "$representative" } } },
      { $match: cursorMatch(frontier) }, { $sort: { sentAt: -1, _id: -1 } }, { $limit: 101 },
    ];
    const keys = await IndexedMessage.aggregate<{ _id: string; sentAt: Date; representative: { id: Types.ObjectId } }>(pipeline).allowDiskUse(true).option({ maxTimeMS: 20000 });
    const selected = keys.slice(0, 100);
    const rows = await IndexedMessage.find({ _id: { $in: selected.map(row => row.representative.id) } }).lean();
    const byId = new Map(rows.map(row => [String(row._id), row]));
    remaining = keys.length > 100;
    for (const [index, entry] of selected.entries()) {
      frontier = `${entry.sentAt.getTime()}:${entry._id}`;
      const message = byId.get(String(entry.representative.id)), channel = message && scope.channelById.get(String(message.channelId));
      const server = channel && scope.serverById.get(String(channel.serverId));
      if (!message || !channel || !server) continue;
      const match = classifyOpportunity(message.text ?? "", [11, 12].includes(channel.channelType ?? -1) ? channel.name : "", message.embeds ?? []);
      if (!match || query.kind !== "all" && query.kind !== match.kind) continue;
      if (literal && !literal.test(`${opportunityText(message.text ?? "", message.embeds ?? [])}\n${match.title}\n${message.author}\n${message.authorUsername}\n${server.name}\n${channel.name}`)) continue;
      data.push({ ...opportunityDto(entry._id, match, message, channel, server), source: "retained", sortAt: entry.sentAt.toISOString() });
      if (data.length > query.limit) { remaining ||= index < selected.length - 1; break; }
    }
    if (data.length > query.limit || !remaining) break;
  }
  const forumPipeline: PipelineStage[] = [
    { $match: { serverId: { $in: scope.servers.map(server => server._id) }, version: OPPORTUNITY_VERSION, postedAt: { $lte: until }, ...(query.kind !== "all" ? { kind: query.kind } : {}) } },
    { $lookup: { from: Channel.collection.name, localField: "channelId", foreignField: "_id", as: "channel" } }, { $unwind: "$channel" },
    { $lookup: { from: Channel.collection.name, localField: "parentId", foreignField: "_id", as: "parent" } }, { $unwind: "$parent" },
    { $match: { "channel.present": { $ne: false }, "channel.restricted": { $ne: true }, "parent.present": { $ne: false }, "parent.restricted": { $ne: true } } },
    { $set: { sentAt: "$postedAt", key: { $concat: ["message:", "$providerMessageId"] } } },
    { $group: { _id: "$key", sentAt: { $max: "$sentAt" }, record: { $first: "$$ROOT" } } },
    { $match: { $and: [cursorMatch(query.before),
      ...(remaining && frontier ? [{ $or: [{ sentAt: { $gt: new Date(Number(frontier.split(":")[0])) } }, { sentAt: new Date(Number(frontier.split(":")[0])), _id: { $gte: frontier.split(":").slice(1).join(":") } }] }] : []),
      ...(literal ? [{ $or: ["record.title", "record.compensation", "record.skills", "record.author", "record.authorUsername", "record.channel.name"].map(field => ({ [field]: literal })) }] : []),
    ] } },
    { $sort: { sentAt: -1, _id: -1 } }, { $limit: query.limit + 1 },
  ];
  const forums = await OpportunityForum.aggregate<{ _id: string; record: ForumRecord }>(forumPipeline).allowDiskUse(true).option({ maxTimeMS: 20000 });
  for (const entry of forums) {
    const row = entry.record, server = scope.serverById.get(String(row.serverId));
    if (!server || !row.postedAt || !row.providerMessageId || !row.title || !row.compensation || !["paid-project", "revenue-project"].includes(row.kind ?? "") || !["hiring", "offering", "venture"].includes(row.intent ?? "")) continue;
    const match = { kind: row.kind as "paid-project" | "revenue-project", intent: row.intent as "hiring" | "offering" | "venture", title: row.title, compensation: row.compensation, reasons: row.reasons ?? [], skills: row.skills ?? [], evidence: [] };
    data.push({ ...opportunityDto(entry._id, match, { ...row, _id: row.channelId, providerMessageId: row.providerMessageId, author: row.author ?? "Unknown author", sentAt: new Date(row.postedAt), text: "" }, row.channel, server), source: "forum", sortAt: new Date(row.postedAt).toISOString() });
  }
  // Prefer original-post metadata over replies/body copies, then recheck current source access.
  const unique = [...new Map(data.map(item => [item.id, item])).values()].sort(compare);
  const originals = await OpportunityOriginal.find({ _id: { $in: unique.filter(item => item.source === "forum").map(item => item.message.providerMessageId) }, expiresAt: { $gt: new Date() } }).lean();
  const originalById = new Map(originals.map(row => [row._id, row]));
  for (const item of unique) {
    const cached = originalById.get(item.message.providerMessageId);
    const message = cached && cachedOriginalDto(cached, item.channel.id);
    const match = message && classifyOpportunity(message.text, item.channel.name, message.embeds);
    if (cached && message && match) {
      Object.assign(item, match, { message, contentCached: true, contentExpiresAt: cached.expiresAt.toISOString() });
    }
  }
  const active = await Server.find({ _id: { $in: unique.map(item => item.server.id) }, active: true }).select("_id").lean();
  const readable = await withoutDeniedForumChildren(await Channel.find({ _id: { $in: unique.map(item => item.channel.id) }, serverId: { $in: active.map(server => server._id) }, present: { $ne: false }, restricted: { $ne: true } }).select("_id serverId parentProviderChannelId").lean());
  const allowed = new Set(readable.map(channel => String(channel._id))), cutoff = scanWindow().since;
  const visible = unique.filter(item => allowed.has(item.channel.id) && (item.source === "forum" || Date.parse(item.message.time) >= cutoff.getTime()));
  const selected = visible.slice(0, query.limit), hasMore = visible.length > query.limit || remaining || forums.length > query.limit;
  const nextCursor = visible.length > query.limit || !remaining ? selected.length ? cursorOf(selected.at(-1)!) : frontier : frontier;
  return { data: selected, demo: false, pagination: { hasMore, nextCursor: hasMore ? nextCursor ?? null : null, windowStartAt: cutoff.toISOString(), windowEndAt: until.toISOString() } };
}

export function opportunityDto(key: string, match: NonNullable<ReturnType<typeof classifyOpportunity>>, message: { _id: Types.ObjectId; providerMessageId: string; channelId: Types.ObjectId; author: string; authorId?: string | null; authorUsername?: string | null; authorAvatarHash?: string | null; authorDiscriminator?: string | null; text?: string | null; sentAt: Date; attachments?: unknown; embeds?: unknown; mentions?: unknown; contentVersion?: number | null; messageType?: number | null; editedAt?: Date | null },
  channel: { _id: Types.ObjectId; serverId: Types.ObjectId; name: string; providerChannelId?: string | null }, server: { _id: Types.ObjectId; name: string; providerGuildId?: string | null; iconHash?: string | null }) {
  const channelId = String(channel._id), serverId = String(server._id);
  return { id: key, ...match, server: { id: serverId, name: server.name, providerGuildId: server.providerGuildId ?? undefined, iconUrl: discordServerIconUrl(server.providerGuildId, server.iconHash) },
    channel: { id: channelId, name: channel.name }, url: `/channels?server=${serverId}&channel=${channelId}`,
    discordUrl: server.providerGuildId && channel.providerChannelId ? `https://discord.com/channels/${server.providerGuildId}/${channel.providerChannelId}/${message.providerMessageId}` : undefined,
    message: { id: String(message._id), providerMessageId: message.providerMessageId, channelId, author: message.author, authorId: message.authorId ?? undefined,
      username: message.authorUsername ?? undefined, discriminator: message.authorDiscriminator ?? undefined, avatarUrl: messageAvatarUrl(message),
      text: message.text ?? "", time: message.sentAt.toISOString(), attachments: message.attachments ?? [], embeds: message.embeds ?? [], mentions: message.mentions ?? [],
      contentVersion: message.contentVersion ?? 0, messageType: message.messageType ?? 0, editedAt: message.editedAt?.toISOString() } };
}
