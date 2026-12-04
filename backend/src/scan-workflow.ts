import { z } from "zod";
import { Account, Channel, IndexedMessage, ScanJob, Server } from "./models/domain.js";
import { messageContentFields } from "./message-content.js";
import { DiscordReadError, type DiscordGet } from "./discord-reader.js";
import { channelSchema, guildSchema, parse } from "./scan-engine.js";
import { higherCursor, readIncrementalPages } from "./incremental-pages.js";
import { afterSnowflake, scanReadWindow, scanWindow, snowflakeTime, SCAN_WINDOW_EXPIRED_MESSAGE } from "./scan-window.js";
import { messageAuthorFields } from "./message-authors.js";

const denied = (error: unknown) => error instanceof DiscordReadError && [403, 404].includes(error.status);
const readableTypes = [0, 5, 10, 11, 12];
export async function runScanWorkflow(options: {
  jobId: string; accountId: string; get: DiscordGet; checkpoint: () => Promise<void>;
  saveJob: (patch: Record<string, unknown>) => Promise<void>;
  pageSize: number; pagesPerChannel: number; discoverySeconds: number;
  beforeRequest?: (continuation?: boolean) => Promise<void>;
}) {
  const { jobId, accountId, get, checkpoint, saveJob } = options;
  const getMetadata = async (path: string, continuation = false) => { await options.beforeRequest?.(continuation); return get(path); };
  const job = await ScanJob.findById(jobId).lean();
  if (!job) throw new Error("Scan job disappeared.");
  const until = job.windowEndAt ?? new Date();
  const guardWindow = () => {
    const window = scanReadWindow(until);
    if (window.since > window.until) throw new DiscordReadError(409, SCAN_WINDOW_EXPIRED_MESSAGE);
    return window;
  };
  guardWindow();
  const stats = { servers: job.servers ?? 0, channels: job.channels ?? 0, messages: job.messages ?? 0,
    skipped: job.skipped ?? 0, inactive: job.inactive ?? 0, alreadyScanned: job.alreadyScanned ?? 0,
    historyRequests: job.historyRequests ?? 0, mappedServers: job.mappedServers ?? 0, mappedChannels: job.mappedChannels ?? 0,
    backlog: job.backlog ?? 0, progress: job.progress ?? 0, server: job.server ?? "Mapping structure", phase: job.phase ?? "mapping" };
  const progress = () => saveJob({ ...stats });

  if (!job.guildsComplete) {
    if (job.refreshMembership !== false) {
      let after = job.discoveryAfter ?? "";
      for (let page = 0; ; page++) {
        if (page >= 100) throw new DiscordReadError(400, "Server discovery exceeded the scan limit.");
        await checkpoint();
        const batch = parse(z.array(guildSchema).max(200), await getMetadata(`/users/@me/guilds?limit=200&with_counts=true${after ? `&after=${after}` : ""}`));
        if (batch.length && BigInt(batch[batch.length - 1].id) <= BigInt(after || "0")) throw new DiscordReadError(502, "Discord returned a repeated server page.");
        if (batch.length) await Server.bulkWrite(batch.map((guild) => ({ updateOne: {
          filter: { accountId, providerGuildId: guild.id }, update: { $set: {
            name: guild.name, description: guild.description ?? "", members: guild.approximate_member_count ?? 0,
            iconHash: guild.icon ?? null, active: true, discoveryJobId: jobId,
          } }, upsert: true,
        } })));
        await checkpoint();
        after = batch.at(-1)?.id ?? after;
        await saveJob({ discoveryAfter: after, guildsComplete: batch.length < 200 });
        if (batch.length < 200) break;
      }
      await Server.updateMany({ accountId, discoveryJobId: { $ne: jobId } }, { $set: { active: false } });
    } else await saveJob({ guildsComplete: true });
  }
  const servers = await Server.find({ accountId, active: true }).sort({ _id: 1 }).lean();
  stats.servers = servers.length;
  if (!job.mapComplete) {
    for (let index = 0; index < servers.length; index++) {
      const server = servers[index];
      if (server.channelsMappedJobId === jobId) continue;
      await checkpoint();
      stats.server = `Mapping ${server.name}`; stats.phase = "mapping";
      await progress();
      let channels: z.infer<typeof channelSchema>[];
      try {
        channels = parse(z.array(channelSchema), await getMetadata(`/guilds/${server.providerGuildId}/channels`));
        try {
          // Finish the current server's metadata pair before yielding so a slow response cannot cause endless repeats.
          const threads = parse(z.object({ threads: z.array(channelSchema) }), await getMetadata(`/guilds/${server.providerGuildId}/threads/active`, true));
          channels = [...channels, ...threads.threads];
        } catch (error) { if (!denied(error)) throw error; }
      } catch (error) {
        if (!denied(error)) throw error;
        stats.skipped++;
        await Channel.updateMany({ serverId: server._id }, { $set: { restricted: true, restrictedUntil: new Date(Date.now() + options.discoverySeconds * 1000) } });
        await Server.updateOne({ _id: server._id }, { $set: { channelsMappedJobId: jobId, issue: "Discord denied channel discovery.", status: "not-scanned" } });
        await progress();
        continue;
      }
      const unique = [...new Map(channels.map((channel) => [channel.id, channel])).values()];
      const categories = new Map(unique.filter((channel) => [4, 15, 16].includes(channel.type)).map((channel) => [channel.id, channel.name]));
      const known = new Map((await Channel.find({ serverId: server._id }).select("providerChannelId name category description channelType parentProviderChannelId present providerLastMessageId").lean()).map(channel => [channel.providerChannelId, channel]));
      const changed = unique.filter(channel => {
        const previous = known.get(channel.id);
        return !previous || previous.name !== channel.name || previous.category !== (categories.get(channel.parent_id ?? "") ?? "Text channels")
          || previous.description !== (channel.topic ?? "") || previous.channelType !== channel.type || (previous.parentProviderChannelId ?? null) !== (channel.parent_id ?? null)
          || previous.present === false || previous.providerLastMessageId !== channel.last_message_id;
      });
      // Activity still refreshes every sync, but unchanged channel structures are not rewritten.
      if (changed.length) await Channel.bulkWrite(changed.map((channel) => ({ updateOne: {
        filter: { serverId: server._id, providerChannelId: channel.id }, update: {
          $set: { name: channel.name, category: categories.get(channel.parent_id ?? "") ?? "Text channels", description: channel.topic ?? "",
            channelType: channel.type, parentProviderChannelId: channel.parent_id ?? null, present: true, mappedJobId: jobId,
            ...(channel.thread_metadata ? { threadArchived: channel.thread_metadata.archived } : {}),
            ...(channel.message_count !== undefined ? { threadMessageCount: channel.message_count } : {}),
            ...(channel.last_message_id !== undefined ? { providerLastMessageId: channel.last_message_id } : {}) },
          ...(channel.last_message_id === undefined ? { $unset: { providerLastMessageId: 1 } } : {}),
          $setOnInsert: { active: false },
        }, upsert: true,
      } })));
      await checkpoint();
      // Archived forum posts are discovered separately and are absent from the active-thread list.
      const forumIds = unique.filter(channel => [15, 16].includes(channel.type)).map(channel => channel.id);
      await Channel.updateMany({ serverId: server._id, providerChannelId: { $nin: unique.map(channel => channel.id) }, present: { $ne: false },
        $nor: [{ channelType: { $in: [10, 11, 12] }, parentProviderChannelId: { $in: forumIds } }] }, { $set: { present: false, active: false } });
      await Server.updateOne({ _id: server._id }, { $set: { channelsMappedJobId: jobId, mappedChannels: unique.length, channels: unique.length, issue: "", status: "monitored" } });
      stats.mappedServers = index + 1; stats.progress = Math.max(stats.progress, Math.floor(40 * (index + 1) / Math.max(1, servers.length)));
      await progress();
    }
    stats.mappedServers = servers.length;
    stats.mappedChannels = await Channel.countDocuments({ serverId: { $in: servers.map((server) => server._id) }, present: { $ne: false } });
    stats.phase = "messages";
    await saveJob({ ...stats, mapComplete: true });
    await Account.updateOne({ _id: accountId, removing: { $ne: true } }, { $set: { topologyMappedAt: new Date(), mappedChannels: stats.mappedChannels,
      ...(job.refreshMembership !== false ? { nextDiscoveryAt: new Date(Date.now() + options.discoverySeconds * 1000) } : {}) } });
  }

  const channels = await Channel.find({ serverId: { $in: servers.map((server) => server._id) }, present: { $ne: false }, channelType: { $in: readableTypes } }).sort({ serverId: 1, _id: 1 }).lean();
  // Make recent conversations available across the account before revisiting busy channels' remaining pages.
  const cutoff = guardWindow().since.getTime();
  const priority = (channel: (typeof channels)[number]) => {
    const recent = channel.providerLastMessageId && snowflakeTime(channel.providerLastMessageId) >= cutoff;
    return recent && !channel.historyScannedAt ? 0 : recent && channel.backlog ? 1 : !channel.providerLastMessageId && !channel.historyScannedAt ? 2 : recent ? 3 : 4;
  };
  channels.sort((a, b) => priority(a) - priority(b));
  const providerIds = channels.map((channel) => channel.providerChannelId).filter((id): id is string => !!id);
  const readableServers = (await Server.find({ active: true }).select("_id").lean()).map(server => server._id);
  const sources = await Channel.find({ providerChannelId: { $in: providerIds }, serverId: { $in: readableServers }, present: { $ne: false }, restricted: { $ne: true } })
    .select("providerChannelId messageCursor syncedThroughAt historyScannedAt").lean();
  const legacyIds = sources.filter((channel) => !channel.messageCursor).map((channel) => channel._id);
  const legacy = legacyIds.length ? await IndexedMessage.aggregate<{ _id: unknown; cursor: string }>([
    { $match: { channelId: { $in: legacyIds }, previewOnly: { $ne: true } } },
    { $group: { _id: "$channelId", cursor: { $max: { $convert: { input: "$providerMessageId", to: "decimal", onError: 0, onNull: 0 } } } } },
    { $project: { cursor: { $toString: "$cursor" } } },
  ]) : [];
  const legacyByRecord = new Map(legacy.map((item) => [String(item._id), item.cursor]));
  const cursors = new Map<string, { cursor: string; through?: Date | null }>();
  for (const source of sources) {
    if (!source.providerChannelId) continue;
    // A scan's wall-clock time does not prove that any message page was saved.
    const inherited = source.messageCursor ?? legacyByRecord.get(String(source._id)) ?? "0";
    const previous = cursors.get(source.providerChannelId);
    cursors.set(source.providerChannelId, { cursor: higherCursor(previous?.cursor, inherited),
      through: inherited !== "0" && source.syncedThroughAt && (!previous?.through || source.syncedThroughAt > previous.through) ? source.syncedThroughAt : previous?.through });
  }
  const recent = scanWindow();
  const cached = new Set((await IndexedMessage.distinct("channelId", { channelId: { $in: channels.map((channel) => channel._id) }, sentAt: { $gte: recent.since, $lte: recent.until } })).map(String));
  const skippedBatch: { channel: (typeof channels)[number]; cursor: string; caughtUp: boolean; index: number }[] = [];
  const flushSkipped = async () => {
    if (!skippedBatch.length) return;
    await checkpoint();
    guardWindow();
    const checkedAt = new Date();
    // These writes never upsert: disconnect can remove records without a late batch recreating them.
    await Channel.bulkWrite(skippedBatch.map(({ channel, cursor, caughtUp }) => ({ updateOne: {
      filter: { _id: channel._id }, update: { $set: {
        messageCursor: cursor, lastProcessedJob: jobId, historyCheckedAt: checkedAt,
        active: !!channel.restricted || cached.has(String(channel._id)),
        ...(caughtUp ? { syncedThroughAt: until, backlog: false } : {}),
      } },
    } })));
    stats.alreadyScanned += skippedBatch.length;
    stats.channels += skippedBatch.filter(({ channel }) => !channel.restricted && cached.has(String(channel._id))).length;
    const last = skippedBatch[skippedBatch.length - 1];
    stats.server = `Checked ${stats.alreadyScanned} unchanged or paused channels`;
    stats.phase = "messages";
    stats.progress = Math.max(stats.progress, Math.min(99, 40 + Math.floor(59 * (last.index + 1) / Math.max(1, channels.length))));
    await progress();
    skippedBatch.length = 0;
  };
  for (let index = 0; index < channels.length; index++) {
    const channel = channels[index];
    if (channel.lastProcessedJob === jobId) continue;
    const window = guardWindow();
    const inherited = cursors.get(channel.providerChannelId!);
    let cursor = higherCursor(channel.messageCursor, inherited?.cursor, afterSnowflake(window.since));
    const coolingDown = !!((channel.restricted && channel.restrictedUntil && channel.restrictedUntil > new Date()) || (channel.historyRetryAt && channel.historyRetryAt > new Date()));
    const unchanged = channel.providerLastMessageId === null || (!!channel.providerLastMessageId && BigInt(channel.providerLastMessageId) <= BigInt(cursor)) || !!(inherited?.through && inherited.through >= until);
    if (coolingDown || unchanged) {
      skippedBatch.push({ channel, cursor, caughtUp: !coolingDown, index });
      if (skippedBatch.length >= 500) await flushSkipped();
      continue;
    }
    await flushSkipped();
    await checkpoint();
    stats.server = `Syncing #${channel.name}`; stats.phase = "messages";
    const finish = async (restricted = channel.restricted ?? false, caughtUp = false) => {
      const hasMessages = cached.has(String(channel._id));
      await checkpoint();
      await Channel.updateOne({ _id: channel._id }, { $set: { messageCursor: cursor, lastProcessedJob: jobId, historyCheckedAt: new Date(), active: restricted || hasMessages,
        ...(caughtUp ? { backlog: false, syncedThroughAt: until } : {}) } });
      if (hasMessages && !restricted) stats.channels++;
      stats.progress = Math.max(stats.progress, Math.min(99, 40 + Math.floor(59 * (index + 1) / Math.max(1, channels.length))));
      await progress();
    };
    try {
      const result = await readIncrementalPages({ get, beforeRequest: options.beforeRequest, channelId: channel.providerChannelId!, cursor, until,
        pageSize: options.pageSize, maxPages: options.pagesPerChannel, checkpoint,
        request: async () => { stats.historyRequests++; await progress(); },
        commit: async (messages, next, done) => {
          const writeWindow = guardWindow();
          const valid = messages.filter((message) => Date.parse(message.timestamp) >= writeWindow.since.getTime());
          if (valid.length) await IndexedMessage.bulkWrite(valid.map((message) => ({ updateOne: {
            filter: { channelId: channel._id, providerMessageId: message.id }, update: { $set: { author: message.author.global_name || message.author.username, ...messageAuthorFields(message.author), ...messageContentFields(message), text: message.content, sentAt: new Date(message.timestamp) }, $unset: { previewOnly: 1 } }, upsert: true,
          } })));
          await checkpoint();
          await Channel.updateOne({ _id: channel._id }, { $set: { messageCursor: next, lastSyncedAt: new Date(), historyCheckedAt: new Date(), historyScannedAt: new Date(),
            restricted: false, historyShared: false, backlog: !done, historyFailures: 0, ...(done ? { syncedThroughAt: until } : {}), active: cached.has(String(channel._id)) || valid.length > 0 }, $unset: { restrictedUntil: 1, historyRetryAt: 1, historyError: 1 } });
          cursor = next; if (valid.length) cached.add(String(channel._id));
          stats.messages += valid.length; await progress();
        },
      });
      const caughtUp = result.done || (!!channel.providerLastMessageId && BigInt(cursor) >= BigInt(channel.providerLastMessageId));
      if (!caughtUp) stats.backlog++;
      cursors.set(channel.providerChannelId!, { cursor, through: caughtUp ? until : inherited?.through });
      await finish(false, caughtUp);
    } catch (error) {
      if (error instanceof DiscordReadError && error.status === 502) {
        // Preserve every committed page and let other channels run. A failed read is never a completed history scan.
        await checkpoint();
        const failures = (channel.historyFailures ?? 0) + 1;
        await Channel.updateOne({ _id: channel._id }, { $set: { backlog: true, historyError: error.message,
          historyRetryAt: new Date(Date.now() + Math.min(300000, 30000 * 2 ** Math.min(4, failures - 1))), historyFailures: failures } });
        stats.backlog++;
        await finish();
        continue;
      }
      if (!denied(error)) throw error;
      stats.skipped++;
      await Channel.updateOne({ _id: channel._id }, { $set: { restricted: true, restrictedUntil: new Date(Date.now() + options.discoverySeconds * 1000) } });
      await finish(true);
    }
  }
  await flushSkipped();
  stats.backlog = await Channel.countDocuments({ _id: { $in: channels.map((channel) => channel._id) }, backlog: true });
  return { ...stats, server: "Incremental sync complete", progress: 100, phase: "complete" };
}
