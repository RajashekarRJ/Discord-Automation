import type { FastifyInstance } from "fastify";
import { Account, Channel, IndexedMessage, ScanJob } from "../models/domain.js";
import { loadServerCatalog, readableChannelFilter, withoutDeniedForumChildren } from "../server-catalog.js";
import { scanWindow } from "../scan-window.js";
import { discordServerIconUrl } from "../discord-avatar.js";
import { messageAvatarUrl } from "../message-authors.js";
import type { Types } from "mongoose";
import { databaseStorage } from "../database-storage.js";

export async function overviewRoutes(app: FastifyInstance) {
  app.get("/database-storage", async (request, reply) => {
    try { return { data: await databaseStorage(), demo: false }; }
    catch (error) { request.log.warn({ err: error }, "Could not read database storage statistics"); return reply.code(503).send({ error: "MongoDB storage usage is unavailable. Please try again." }); }
  });
  app.get("/overview", async () => {
    const window = scanWindow();
    const [catalog, connectedAccounts, activeJobs] = await Promise.all([
      loadServerCatalog(), Account.countDocuments({ status: { $in: ["online", "idle"] }, removing: { $ne: true } }),
      ScanJob.countDocuments({ active: true, status: { $in: ["queued", "processing"] } }),
    ]);
    const serverByMembership = new Map(catalog.flatMap((entry) => entry.memberships.map((member) => [String(member._id), entry] as const)));
    const accessible = await withoutDeniedForumChildren(await Channel.find({ serverId: { $in: catalog.flatMap((entry) => entry.memberships.map((member) => member._id)) },
      present: { $ne: false }, restricted: { $ne: true }, ...readableChannelFilter }).select("_id providerChannelId name serverId parentProviderChannelId").lean());
    const channelsById = new Map(accessible.map((channel) => [String(channel._id), channel]));
    const [summary] = await IndexedMessage.aggregate<{
      totals: { messages: number; channels: Types.ObjectId[] }[]; hours: { _id: string; value: number }[];
      recent: { _id: Types.ObjectId }[];
    }>([
      { $match: { channelId: { $in: accessible.map((channel) => channel._id) }, sentAt: { $gte: window.since, $lte: window.until } } },
      // Keep message bodies out of blocking stages: shared MongoDB tiers cannot spill sorts to disk.
      { $project: { channelId: 1, providerMessageId: 1, sentAt: 1, authorId: 1 } },
      // Discord message IDs are globally unique, including copies indexed by different accounts.
      // Deduplicating directly avoids a channel lookup for every stored message.
      { $group: {
        _id: "$providerMessageId",
        sentAt: { $max: "$sentAt" },
        representative: { $max: { sentAt: "$sentAt", authorId: { $ifNull: ["$authorId", ""] }, id: "$_id", channelId: "$channelId" } },
      } },
      { $facet: {
        totals: [{ $group: { _id: null, messages: { $sum: 1 }, channels: { $addToSet: "$representative.channelId" } } }],
        hours: [{ $group: { _id: { $dateToString: { date: "$sentAt", format: "%Y-%m-%dT%H:00:00.000Z", timezone: "UTC" } }, value: { $sum: 1 } } }, { $sort: { _id: 1 } }],
        recent: [{ $sort: { sentAt: -1, "representative.id": -1 } }, { $limit: 5 }, { $project: { _id: "$representative.id" } }],
      } },
    ]).allowDiskUse(true);
    const recentIds = summary?.recent.map((message) => message._id) ?? [];
    const recent = await IndexedMessage.find({ _id: { $in: recentIds } })
      .select("channelId author authorId authorAvatarHash authorDiscriminator text sentAt").lean();
    const recentById = new Map(recent.map((message) => [String(message._id), message]));
    const hours = new Map(summary?.hours.map((hour) => [hour._id, hour.value]));
    const firstHour = Math.floor(window.since.getTime() / 3600000) * 3600000;
    const activity = Array.from({ length: Math.floor((window.until.getTime() - firstHour) / 3600000) + 1 }, (_, index) => {
      const hour = new Date(firstHour + index * 3600000).toISOString(); return { hour, value: hours.get(hour) ?? 0 };
    });
    return { demo: false, data: {
      updatedAt: window.until.toISOString(), windowStartAt: window.since.toISOString(),
      metrics: { connectedAccounts, servers: catalog.length, accessibleChannels: new Set(accessible.map((channel) => channel.providerChannelId || String(channel._id))).size,
        indexedChannels: new Set((summary?.totals[0]?.channels ?? []).map((id) => channelsById.get(String(id))?.providerChannelId || String(id))).size,
        messages: summary?.totals[0]?.messages ?? 0, activeJobs },
      activity,
      recentServers: [...catalog].sort((a, b) => b.latest.updatedAt.getTime() - a.latest.updatedAt.getTime()).slice(0, 5).map(({ canonical, latest, memberships, channelCount }) => ({
        id: String(canonical._id), name: latest.name, channels: channelCount, accounts: memberships.length, iconUrl: discordServerIconUrl(latest.providerGuildId, latest.iconHash),
      })),
      recentMessages: recentIds.flatMap((id) => {
        const message = recentById.get(String(id));
        if (!message) return []; // Retention/disconnect may remove a record between the two reads.
        const channel = channelsById.get(String(message.channelId))!;
        const server = serverByMembership.get(String(channel.serverId))!;
        return [{ id: String(message._id), author: message.author, avatarUrl: messageAvatarUrl(message), text: message.text, time: message.sentAt.toISOString(),
          channel: channel.name, channelId: String(channel._id), server: server.latest.name, serverId: String(server.canonical._id) }];
      }),
    } };
  });
}
