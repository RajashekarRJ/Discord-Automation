import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { ScanError, type ScanService } from "../scan-service.js";
import { Account, Channel, IndexedMessage, ScanJob, Server } from "../models/domain.js";
import { scanWindow } from "../scan-window.js";
import { discordServerIconUrl } from "../discord-avatar.js";
import { catalogChannels, loadServerCatalog, serverMemberships, withoutDeniedForumChildren } from "../server-catalog.js";
import { createMessageAuthorEnricher, messageAvatarUrl } from "../message-authors.js";
import { loadMessagePage, messagePageQuery } from "../message-pages.js";
import type { createChannelHistory } from "../channel-history.js";
import { discordMessagePage } from "../discord-message-page.js";

export async function scanRoutes(app: FastifyInstance, { scans, refreshServerIcons, enrichAuthors, channelHistory, workerLimit = 8, intervalSeconds = 60, onHistoryCleared }: { scans: ScanService; refreshServerIcons?: () => Promise<void>; enrichAuthors?: ReturnType<typeof createMessageAuthorEnricher>; channelHistory?: ReturnType<typeof createChannelHistory>; workerLimit?: number; intervalSeconds?: number; onHistoryCleared?: (before: string) => void }) {
  app.get("/scan-status", async () => {
    const [totalAccounts, groups, waiting] = await Promise.all([
      Account.countDocuments({ removing: { $ne: true } }),
      ScanJob.aggregate<{ _id: string; count: number }>([{ $match: { active: true } }, { $group: { _id: "$status", count: { $sum: 1 } } }]),
      ScanJob.aggregate<{ oldest: Date }>([{ $match: { active: true, status: "queued" } }, { $group: { _id: null, oldest: { $min: { $cond: [{ $gt: ["$lastServedAt", new Date(0)] }, "$lastServedAt", "$createdAt"] } } } }]),
    ]);
    const counts = new Map(groups.map((group) => [group._id, group.count]));
    return { demo: false, data: { totalAccounts, queued: counts.get("queued") ?? 0, processing: counts.get("processing") ?? 0, paused: counts.get("paused") ?? 0,
      ...(scans.runtime?.() ?? { workerLimit, intervalSeconds }), longestWaitingSeconds: waiting[0]?.oldest ? Math.max(0, Math.floor((Date.now() - waiting[0].oldest.getTime()) / 1000)) : 0 } };
  });
  app.post("/accounts/actions", async (request, reply) => {
    const parsed = z.object({ accountIds: z.array(z.string().regex(/^[a-f\d]{24}$/i)).min(1).max(500), action: z.enum(["scan", "pause", "resume"]) }).strict().safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Choose up to 500 accounts and scan, pause, or resume." });
    if (!scans.bulk) return reply.code(503).send({ error: "Bulk controls are unavailable." });
    try { return { data: await scans.bulk(parsed.data.accountIds, parsed.data.action), demo: false }; }
    catch (error) { return reply.code(error instanceof ScanError ? error.statusCode : 500).send({ error: error instanceof ScanError ? error.message : "Could not update these accounts." }); }
  });
  app.get("/scan-jobs", async () => ({ data: await scans.list(), demo: false }));
  app.post("/scan-jobs/clear-history", async (request, reply) => {
    if (!z.object({}).strict().safeParse(request.body).success) return reply.code(400).send({ error: "Confirm clearing finished scan history." });
    const before = new Date();
    const result = await ScanJob.deleteMany({ active: { $ne: true }, status: { $in: ["completed", "failed", "restricted", "cancelled"] },
      $or: [{ updatedAt: { $lte: before } }, { updatedAt: { $exists: false } }] });
    onHistoryCleared?.(before.toISOString());
    return { data: { removed: result.deletedCount, before: before.toISOString() }, demo: false };
  });
  app.post<{ Params: { id: string } }>("/accounts/:id/scan", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request, reply) => {
    try { return reply.code(202).send({ data: await scans.enqueue(request.params.id), demo: false }); }
    catch (error) { return reply.code(error instanceof ScanError ? error.statusCode : 500).send({ error: error instanceof ScanError ? error.message : "Could not queue the scan. Please try again." }); }
  });
  app.post<{ Params: { id: string; action: string } }>("/scan-jobs/:id/:action", async (request, reply) => {
    const action = z.enum(["pause", "resume", "cancel"]).safeParse(request.params.action);
    if (!action.success) return reply.code(400).send({ error: "Choose pause, resume, or cancel." });
    try { return { data: await scans.control(request.params.id, action.data), demo: false }; }
    catch (error) { return reply.code(error instanceof ScanError ? error.statusCode : 500).send({ error: error instanceof ScanError ? error.message : "Could not update this scan." }); }
  });
  app.post<{ Params: { id: string } }>("/accounts/:id/auto-scan", async (request, reply) => {
    const body = z.object({ enabled: z.boolean() }).strict().safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: "Choose whether automatic scanning is enabled." });
    if (!scans.setAutomatic) return reply.code(503).send({ error: "Automatic scanning is unavailable." });
    try { return { data: await scans.setAutomatic(request.params.id, body.data.enabled), demo: false }; }
    catch (error) { return reply.code(error instanceof ScanError ? error.statusCode : 500).send({ error: error instanceof ScanError ? error.message : "Could not update automatic scanning." }); }
  });
  app.get("/servers", async () => {
    void refreshServerIcons?.().catch(() => {});
    return { data: (await loadServerCatalog()).map(({ canonical, latest: server, memberships, channelCount }) => ({
    id: String(canonical._id), providerGuildId: server.providerGuildId, accountId: String(canonical.accountId), accountIds: memberships.map((member) => String(member.accountId)), membershipIds: memberships.map((member) => String(member._id)), name: server.name, members: Math.max(...memberships.map((member) => member.members ?? 0)), channels: channelCount,
    status: server.status ?? "not-scanned", flags: 0, groups: server.groups ?? [], description: server.description ?? "", topics: server.topics ?? [],
    lastScanned: (server.lastScannedAt ?? (server.channelsMappedJobId ? server.updatedAt : undefined))?.toISOString() ?? "Never", suspiciousUsers: 0, activeDiscussions: 0, color: "#8647F5",
    iconUrl: discordServerIconUrl(server.providerGuildId, server.iconHash),
    mappedChannels: channelCount,
    })), demo: false };
  });
  app.get<{ Params: { id: string } }>("/servers/:id/channels", async (request, reply) => {
    if (!/^[a-f\d]{24}$/i.test(request.params.id)) return reply.code(400).send({ error: "Select a server to view channels." });
    const memberships = await serverMemberships(request.params.id);
    if (!memberships.length) return reply.code(404).send({ error: "Server not found." });
    return { data: (await catalogChannels(memberships.map((server) => server._id))).map((channel) => ({
      id: String(channel._id), providerChannelId: channel.providerChannelId, serverId: String(channel.serverId), name: channel.name, type: channel.channelType ?? 0, parentProviderChannelId: channel.parentProviderChannelId, category: channel.category ?? "Text channels", unread: 0, description: channel.description ?? "", restricted: channel.restricted ?? false,
      historyStatus: channel.historyError ? "retrying" : channel.backlog ? "syncing" : channel.historyScannedAt ? "ready" : "pending",
      historyRetryAt: channel.historyRetryAt?.toISOString(),
    })), demo: false };
  });
  app.get<{ Params: { id: string } }>("/servers/:id/structure", async (request, reply) => {
    if (!/^[a-f\d]{24}$/i.test(request.params.id)) return reply.code(400).send({ error: "Select a server." });
    const memberships = await serverMemberships(request.params.id);
    if (!memberships.length) return reply.code(404).send({ error: "Server not found." });
    return { data: (await catalogChannels(memberships.map((server) => server._id), true)).map((channel) => ({
      id: String(channel._id), providerChannelId: channel.providerChannelId, name: channel.name, type: channel.channelType ?? 0,
      parentProviderChannelId: channel.parentProviderChannelId ?? null, category: channel.category, restricted: channel.restricted,
    })), demo: false };
  });
  app.get<{ Params: { id: string } }>("/channels/:id/details", async (request, reply) => {
    if (!/^[a-f\d]{24}$/i.test(request.params.id)) return reply.code(400).send({ error: "Choose a channel." });
    const original = await Channel.findOne({ _id: request.params.id, present: { $ne: false } }).lean();
    if (!original) return reply.code(404).send({ error: "Channel not found." });
    const memberships = await serverMemberships(String(original.serverId));
    const channel = (await catalogChannels(memberships.map(server => server._id), true)).find(entry => original.providerChannelId ? entry.providerChannelId === original.providerChannelId : String(entry._id) === String(original._id));
    if (!channel) return reply.code(403).send({ error: "This channel is not readable with the connected accounts." });
    return { data: { id: String(channel._id), serverId: String(channel.serverId), providerChannelId: channel.providerChannelId, name: channel.name, category: channel.category ?? "", description: channel.description ?? "", type: channel.channelType ?? 0, parentProviderChannelId: channel.parentProviderChannelId, unread: 0, restricted: false }, demo: false };
  });
  app.get<{ Params: { id: string } }>("/channels/:id/messages", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!/^[a-f\d]{24}$/i.test(request.params.id)) return reply.code(400).send({ error: "Select a channel to view messages." });
    const query = messagePageQuery.safeParse(request.query);
    if (!query.success) return reply.code(400).send({ error: "Choose a valid message page and one before/after cursor." });
    const channel = await Channel.findOne({ _id: request.params.id, present: { $ne: false } }).lean();
    if (!channel || !await Server.exists({ _id: channel.serverId, active: true })) return reply.code(404).send({ error: "Channel not found." });
    if ([15, 16].includes(channel.channelType ?? -1)) return reply.code(400).send({ error: "Choose a forum post to read its messages." });
    const memberships = await serverMemberships(String(channel.serverId));
    const sources = await withoutDeniedForumChildren(await Channel.find({ serverId: { $in: memberships.map((server) => server._id) }, present: { $ne: false },
      ...(channel.providerChannelId ? { providerChannelId: channel.providerChannelId } : { _id: channel._id }), restricted: { $ne: true } }).select("_id serverId parentProviderChannelId").lean());
    if (!sources.length) return reply.code(403).send({ error: "This channel is not readable with the account's current permissions." });
    const sourceServerIds = new Set(sources.map((source) => String(source.serverId)));
    const accountIds = memberships.filter(server => sourceServerIds.has(String(server._id))).map(server => server.accountId);
    const accountByServer = new Map(memberships.map(server => [String(server._id), server.accountId]));
    const historySources = sources.flatMap(source => { const accountId = accountByServer.get(String(source.serverId)); return accountId ? [{ ...source, accountId }] : []; });
    const sync = channel.providerChannelId && channelHistory ? await channelHistory.refresh({ providerChannelId: channel.providerChannelId, sources: historySources, accountIds, ...query.data }) : undefined;
    const deniedIds = new Set(sync?.deniedIds ?? []);
    const readableSources = sources.filter(source => !deniedIds.has(String(source._id)));
    if (!readableSources.length) return reply.code(403).send({ error: "This channel is no longer readable with the connected accounts." });
    if (query.data.source === "discord") {
      if (!sync || !sync.checked && !sync.messages?.length) return reply.code(503).send({ error: sync?.error ?? "Direct Discord history is unavailable. Try again shortly." });
      // A parent forum can become inaccessible while its message request is in flight.
      const current = await withoutDeniedForumChildren(await Channel.find({ _id: { $in: readableSources.map(source => source._id) }, present: { $ne: false }, restricted: { $ne: true } }).select("_id serverId parentProviderChannelId").lean());
      if (!current.length || sync.sourceId && !current.some(source => String(source._id) === sync.sourceId)) return reply.code(403).send({ error: "This channel is no longer readable with the connected accounts." });
      if (sync.error && !sync.messages?.length) return reply.code(503).send({ error: sync.error });
      return discordMessagePage(request.params.id, sync, query.data);
    }
    const loaded = await loadMessagePage(readableSources.map((source) => source._id), query.data);
    const messages = sync?.hasMore ? loaded.messages.filter(message => query.data.after
      ? !sync.newestId || BigInt(message.providerMessageId) <= BigInt(sync.newestId)
      : !sync.oldestId || BigInt(message.providerMessageId) >= BigInt(sync.oldestId)) : loaded.messages;
    const pagination = loaded.pagination;
    if (messages.length) {
      pagination.oldestCursor = `${messages[0].sentAt.getTime()}:${messages[0].providerMessageId}`;
      pagination.newestCursor = `${messages.at(-1)!.sentAt.getTime()}:${messages.at(-1)!.providerMessageId}`;
      if (pagination.hasMore) pagination.nextCursor = query.data.after ? pagination.newestCursor : pagination.oldestCursor;
    }
    if (sync?.error && !messages.length) return reply.code(503).send({ error: sync.error });
    if (sync?.hasMore && !pagination.hasMore && messages.length) {
      pagination.hasMore = true;
      pagination.nextCursor = query.data.after ? pagination.newestCursor : pagination.oldestCursor;
    }
    const refreshed = channel.providerChannelId && enrichAuthors ? await enrichAuthors({ providerChannelId: channel.providerChannelId,
      channelIds: readableSources.map((source) => source._id), accountIds: memberships.filter((server) => readableSources.some(source => String(source.serverId) === String(server._id))).map((server) => server.accountId), messages }) : undefined;
    const responseWindow = scanWindow();
    return { data: messages.filter((message) => message.sentAt >= responseWindow.since).map((message) => {
      const content = { ...message, ...refreshed?.get(message.providerMessageId) };
      return { id: String(message._id), providerMessageId: message.providerMessageId, channelId: request.params.id, author: message.author,
        avatarUrl: messageAvatarUrl(content), authorId: content.authorId, username: content.authorUsername, discriminator: content.authorDiscriminator,
        text: message.text, time: message.sentAt.toISOString(),
        attachments: content.attachments ?? [], embeds: content.embeds ?? [], mentions: content.mentions ?? [],
        editedAt: content.editedAt?.toISOString(), messageType: content.messageType ?? 0, contentVersion: content.contentVersion ?? 0 };
    }), pagination, ...(sync ? { sync } : {}), demo: false };
  });
}
