import { randomUUID } from "node:crypto";
import type { Types } from "mongoose";
import { Account, Channel, OpportunityForum, OpportunityOriginal, OpportunitySource, Server } from "./models/domain.js";
import type { createForumPosts } from "./forum-posts.js";
import { ForumError } from "./forum-posts.js";
import { classifyOpportunity, OPPORTUNITY_VERSION } from "./opportunity-rules.js";
import { messageAuthorFields } from "./message-authors.js";
import { originalCacheWrite, originalSourceAllowed, removeAccountOriginals } from "./opportunity-originals.js";
import type { createChannelHistory } from "./channel-history.js";
import { drainDiscoveryQueue } from "./discovery-queue.js";

/** Fair, bounded parallel discovery; reviewed originals are cached before results are published. */
export function createOpportunityDiscovery(forums: ReturnType<typeof createForumPosts>, changed?: () => void, options: { automatic?: boolean; pagesPerSlice?: number; drainBacklog?: boolean; concurrency?: number; history?: ReturnType<typeof createChannelHistory> } = {}) {
  const leaseId = randomUUID();
  let closed = false, running: Promise<void> | undefined, due = 0;
  let sourceIds: string[] = [], error: string | undefined;
  const blocked = new Set<string>();
  const warmCooldown = new Map<string, number>();
  const active = new Map<string, { accountIds: string[]; promise: Promise<void> }>();
  const timer = options.automatic === false ? undefined : setInterval(() => ensure(), 1000); timer?.unref();

  async function catalog() {
    const actors = await Account.find({ removing: { $ne: true }, status: { $in: ["online", "idle"] }, encryptedCredential: { $exists: true } }).select("_id").lean();
    const servers = await Server.find({ accountId: { $in: actors.filter(actor => !blocked.has(String(actor._id))).map(actor => actor._id) }, active: true }).select("_id accountId").lean();
    const byServer = new Map(servers.map(server => [String(server._id), server]));
    const parents = await Channel.find({ serverId: { $in: servers.map(server => server._id) }, channelType: { $in: [15, 16] }, present: { $ne: false }, restricted: { $ne: true }, providerChannelId: { $exists: true } }).select("_id serverId providerChannelId name").sort({ _id: 1 }).lean();
    const groups = new Map<string, typeof parents>();
    for (const parent of parents) { const key = parent.providerChannelId!; groups.set(key, [...(groups.get(key) ?? []), parent]); }
    return { groups: [...groups.values()].sort((a, b) => Number(/job|hir|work|market|project|freelanc|business/i.test(b[0].name)) - Number(/job|hir|work|market|project|freelanc|business/i.test(a[0].name))), byServer };
  }
  async function cycle() {
    const { groups, byServer } = await catalog();
    sourceIds = groups.map(group => group[0].providerChannelId!);
    error = !groups.length ? "No readable forums are available through connected sessions." : undefined;
    const states = await OpportunitySource.find({ _id: { $in: sourceIds } }).select("version complete nextCheckAt retryAt updatedAt").lean();
    const bySource = new Map(states.map(state => [state._id, state]));
    const queue = groups.filter(group => {
      const state = bySource.get(group[0].providerChannelId!);
      return !state || (!state.retryAt || state.retryAt.getTime() <= Date.now()) && (state.version !== OPPORTUNITY_VERSION || !state.complete || !state.nextCheckAt || state.nextCheckAt.getTime() <= Date.now());
    });
    // Keep fairness across time slices/restarts, even if slow pages consume the entire cycle budget.
    queue.sort((a, b) => (bySource.get(a[0].providerChannelId!)?.updatedAt?.getTime() ?? 0) - (bySource.get(b[0].providerChannelId!)?.updatedAt?.getTime() ?? 0));
    const deadline = Date.now() + 30000;
    const work = async (group: typeof groups[number]) => {
        const key = group[0].providerChannelId!;
        const accountIds = group.flatMap(parent => { const server = byServer.get(String(parent.serverId)); return server ? [String(server.accountId)] : []; });
        let more = false;
        const promise = search(group[0], accountIds).then(value => { more = value === true; }).catch(() => {});
        active.set(key, { accountIds, promise }); await promise; active.delete(key);
        return more;
    };
    const [result] = await Promise.all([drainDiscoveryQueue(queue, work, { concurrency: options.concurrency ?? 4, deadline, stopped: () => closed, continuePages: options.drainBacklog }), warmExisting(deadline).catch(() => {})]);
    if (result.remaining) due = 0;
  }
  // Warm existing metadata results without restarting their forum pagination.
  async function warmExisting(deadline: number) {
    if (!options.history || closed) return;
    for (const [id, until] of warmCooldown) if (until <= Date.now()) warmCooldown.delete(id);
    const missing = await OpportunityForum.aggregate<{ channelId: Types.ObjectId; providerMessageId: string; accountId: Types.ObjectId }>([
      { $match: { version: OPPORTUNITY_VERSION, forumProviderId: { $in: sourceIds }, providerMessageId: { $nin: [...warmCooldown.keys()] } } },
      { $project: { channelId: 1, providerMessageId: 1, accountId: 1, postedAt: 1 } }, { $sort: { postedAt: -1 } },
      { $lookup: { from: OpportunityOriginal.collection.name, localField: "providerMessageId", foreignField: "_id", as: "cached", pipeline: [{ $match: { expiresAt: { $gt: new Date() } } }, { $project: { _id: 1 } }] } },
      { $match: { "cached.0": { $exists: false } } }, { $limit: 8 }, { $project: { channelId: 1, providerMessageId: 1, accountId: 1 } },
    ]);
    for (const record of missing) {
      if (closed || Date.now() >= deadline) break;
      if (blocked.has(String(record.accountId))) continue;
      warmCooldown.set(record.providerMessageId, Date.now() + 60000);
      const source = await originalSourceAllowed(String(record.channelId));
      const channel = source?.channel;
      if (!channel?.providerChannelId) continue;
      const key = `warm:${record.providerMessageId}`;
      const promise = (async () => {
        const result = await options.history!.refresh({ providerChannelId: channel.providerChannelId!, sources: [{ _id: channel._id, serverId: channel.serverId, accountId: record.accountId }], accountIds: [record.accountId], source: "discord", messageId: record.providerMessageId, limit: 1 });
        const raw = result.messages?.find(message => message.id === record.providerMessageId);
        if (!closed && !blocked.has(String(record.accountId)) && raw && await originalSourceAllowed(String(record.channelId))) {
          await OpportunityOriginal.bulkWrite([originalCacheWrite(record.accountId, channel.providerChannelId!, raw, channel.providerLastMessageId ?? raw.id)]);
          changed?.();
        }
      })().catch(() => {});
      active.set(key, { accountIds: [String(record.accountId)], promise }); await promise; active.delete(key);
    }
  }
  async function search(parent: Awaited<ReturnType<typeof catalog>>["groups"][number][number], accountIds: string[]) {
    const key = parent.providerChannelId!;
    if (closed || accountIds.every(id => blocked.has(id))) return;
    await OpportunitySource.updateOne({ _id: key }, { $setOnInsert: { version: OPPORTUNITY_VERSION, offset: 0, complete: false } }, { upsert: true }).catch(() => {});
    const now = new Date();
    const state = await OpportunitySource.findOneAndUpdate({ _id: key, $and: [
      { $or: [{ leaseUntil: { $lte: now } }, { leaseUntil: { $exists: false } }, { leaseId }] },
      { $or: [{ complete: { $ne: true } }, { nextCheckAt: { $lte: now } }, { version: { $ne: OPPORTUNITY_VERSION } }] },
      { $or: [{ retryAt: { $lte: now } }, { retryAt: { $exists: false } }] },
    ] }, { $set: { leaseId, leaseUntil: new Date(Date.now() + 120000) } }, { returnDocument: "after" }).lean();
    if (!state) return;
    const initialComplete = state.version === OPPORTUNITY_VERSION && !!state.initialComplete;
    if (state.version !== OPPORTUNITY_VERSION) await OpportunitySource.updateOne({ _id: key, leaseId }, { $set: { initialComplete: false, frontier: [], pendingFrontier: [], postsChecked: 0 } });
    let offset = state.version === OPPORTUNITY_VERSION && !state.complete ? state.offset ?? 0 : 0;
    const frontier = state.version === OPPORTUNITY_VERSION ? state.frontier ?? [] : [];
    let pendingFrontier = offset ? state.pendingFrontier ?? [] : [];
    try {
      // Fair slices yield to other forums. The saved offset is resumed in the next cycle.
      let remaining = false;
      for (let slice = 0; slice < (options.pagesPerSlice ?? 1) && !closed; slice++) {
        if (accountIds.every(id => blocked.has(id))) return;
        const page = await forums.list(String(parent._id), { offset, limit: 25, q: "" }, true);
        if (closed || accountIds.every(id => blocked.has(id))) return;
        const posts = await Channel.find({ _id: { $in: page.data.map(post => post.id) }, present: { $ne: false }, restricted: { $ne: true } }).lean();
        const byId = new Map(posts.map(post => [String(post._id), post]));
        const serverIds = posts.map(post => post.serverId);
        const [servers, sourceParents] = await Promise.all([
          Server.find({ _id: { $in: serverIds }, active: true }).select("_id accountId").lean(),
          Channel.find({ serverId: { $in: serverIds }, providerChannelId: key, present: { $ne: false }, restricted: { $ne: true } }).select("_id serverId").lean(),
        ]);
        const serverMap = new Map(servers.map(server => [String(server._id), server]));
        const parentMap = new Map(sourceParents.map(source => [String(source.serverId), source]));
        const tokens = page.data.map(post => `${post.providerChannelId}:${post.lastMessageAt ?? ""}`);
        if (!offset) pendingFrontier = tokens;
        const rejected: string[] = [];
        const updates = [];
        const originals = [];
        const cachedOwners = [];
        for (const original of page.originals ?? []) {
          const post = byId.get(original.channelId), server = post && serverMap.get(String(post.serverId));
          if (!post || !server || blocked.has(String(server.accountId)) || closed) continue;
          const sourceParent = parentMap.get(String(server._id));
          if (!sourceParent) continue;
          const recordId = `${post._id}:${original.message.id}`;
          const match = classifyOpportunity(original.message.content, post.name, original.message.embeds);
          if (!match) { rejected.push(recordId); continue; }
          if (!original.cached) originals.push(originalCacheWrite(server.accountId, post.providerChannelId!, original.message, post.providerLastMessageId ?? original.message.id));
          else cachedOwners.push({ updateOne: { filter: { _id: original.message.id, expiresAt: { $gt: new Date() } }, update: { $addToSet: { accountIds: server.accountId } } } });
          // Classification metadata stays compact; bodies and evidence use the expiring original cache.
          const { evidence: _evidence, ...facts } = match;
          updates.push({ updateOne: { filter: { _id: recordId }, update: { $set: { ...facts, version: OPPORTUNITY_VERSION, forumProviderId: key, channelId: post._id,
            parentId: sourceParent._id, serverId: server._id, accountId: server.accountId, providerMessageId: original.message.id,
            author: original.message.author.global_name || original.message.author.username, ...messageAuthorFields(original.message.author),
            postedAt: new Date(original.message.timestamp), activityAt: new Date(page.data.find(item => item.id === original.channelId)?.lastMessageAt ?? original.message.timestamp), checkedAt: new Date() } }, upsert: true } });
        }
        if (closed || accountIds.every(id => blocked.has(id))) return;
        if (page.unavailableChannelIds?.length) await OpportunityForum.deleteMany({ channelId: { $in: page.unavailableChannelIds } });
        if (rejected.length) await OpportunityForum.deleteMany({ _id: { $in: rejected } });
        if (originals.length || cachedOwners.length) await OpportunityOriginal.bulkWrite([...originals, ...cachedOwners]);
        if (updates.length) await OpportunityForum.bulkWrite(updates);
        const caughtUp = initialComplete && frontier.length > 0 && tokens.some(token => frontier.includes(token));
        const complete = !page.pagination.hasMore || caughtUp;
        const limited = !page.pagination.hasMore && page.pagination.total !== undefined && offset + page.data.length < page.pagination.total;
        offset = page.pagination.nextOffset ?? 0;
        await OpportunitySource.updateOne({ _id: key, leaseId }, { $set: { version: OPPORTUNITY_VERSION, sourceAccountId: servers[0]?.accountId, complete, offset: complete ? 0 : offset, pendingFrontier,
          ...(complete ? { initialComplete: true, frontier: pendingFrontier, nextCheckAt: new Date(Date.now() + 300000), limited } : {}), leaseUntil: new Date(Date.now() + 120000), error: "" },
          $unset: { retryAt: 1 }, $inc: { postsChecked: page.originals?.length ?? 0 } });
        changed?.();
        remaining = !complete;
        if (complete) break;
      }
      return remaining;
    } catch (failure) {
      if (!closed) await OpportunitySource.updateOne({ _id: key, leaseId }, { $set: { retryAt: new Date(Date.now() + 60000), error: failure instanceof ForumError ? failure.message : "An original-post request could not finish. It will resume from the saved page." } }).catch(() => {});
    } finally { await OpportunitySource.updateOne({ _id: key, leaseId }, { $unset: { leaseId: 1, leaseUntil: 1 } }).catch(() => {}); }
  }
  function ensure(force = false) {
    if (closed || running || !force && Date.now() < due) return;
    due = Date.now() + 10000;
    running = cycle().catch(() => { error = "Forum discovery could not reach storage. It will retry."; }).finally(() => { running = undefined; });
  }
  return {
    ensure,
    async refresh() { await OpportunitySource.updateMany({ _id: { $in: sourceIds }, complete: true }, { $set: { nextCheckAt: new Date() } }); ensure(true); },
    async status() {
      const states = await OpportunitySource.find({ _id: { $in: sourceIds }, version: OPPORTUNITY_VERSION }).lean();
      const completed = states.filter(state => state.initialComplete).length;
      return { running: !!running, complete: sourceIds.length > 0 && !error && completed === sourceIds.length && !states.some(state => state.error), forumsTotal: sourceIds.length, forumsCompleted: completed,
        postsChecked: states.reduce((sum, state) => sum + (state.postsChecked ?? 0), 0), failedForums: states.filter(state => state.error).length,
        limitedForums: states.filter(state => state.limited).length, ...(error || states.some(state => state.error) ? { error: error ?? states.find(state => state.error)?.error } : {}) };
    },
    async disconnect(accountId: string) {
      blocked.add(accountId);
      await Promise.allSettled([...active.values()].filter(entry => entry.accountIds.includes(accountId)).map(entry => entry.promise));
      const affected = [...new Set([...(await OpportunityForum.distinct("forumProviderId", { accountId })), ...(await OpportunitySource.distinct("_id", { sourceAccountId: accountId }))])];
      await OpportunityForum.deleteMany({ accountId });
      await removeAccountOriginals(accountId);
      await OpportunitySource.updateMany({ _id: { $in: affected } }, { $set: { offset: 0, complete: false, initialComplete: false, frontier: [], pendingFrontier: [] }, $unset: { retryAt: 1 } });
    },
    async close() { closed = true; clearInterval(timer); await running; },
  };
}
