import { z } from "zod";
import { Account, Channel, OpportunityOriginal, Server } from "./models/domain.js";
import { decryptCredential } from "./credential-vault.js";
import type { DiscordSession } from "./account-import.js";
import { abortable, discordReader, DiscordReadError, type DiscordReaderFactory } from "./discord-reader.js";
import { channelSchema, messageSchema, parse, type MessageData } from "./scan-engine.js";
import { forumChannelTypes, serverMemberships } from "./server-catalog.js";
import { snowflakeTime } from "./scan-window.js";

export class ForumError extends Error { constructor(message: string, public statusCode = 503) { super(message); } }
export const forumQuery = z.object({ offset: z.coerce.number().int().min(0).max(9975).default(0), limit: z.coerce.number().int().min(1).max(25).default(25), q: z.string().trim().max(100).default("") }).strict();
export type ForumQuery = z.infer<typeof forumQuery>;
export function parseForumPage(value: unknown, parentId: string) {
  const page = parse(z.object({ threads: z.array(channelSchema).max(25), has_more: z.boolean(), total_results: z.number().int().nonnegative().optional() }), value);
  if (page.threads.some(thread => thread.parent_id !== parentId || thread.type !== 11)) throw new DiscordReadError(502, "Discord returned posts from an unexpected forum.");
  if (page.has_more && !page.threads.length) throw new DiscordReadError(502, "Discord returned a forum page that did not advance.");
  return page;
}
function postDto(post: { _id: unknown; serverId: unknown; providerChannelId?: string | null; parentProviderChannelId?: string | null; name: string; category?: string | null; description?: string | null; providerLastMessageId?: string | null; threadArchived?: boolean | null; threadMessageCount?: number | null }) {
  const activity = post.providerLastMessageId || post.providerChannelId;
  return { id: String(post._id), serverId: String(post.serverId), providerChannelId: post.providerChannelId ?? undefined, parentProviderChannelId: post.parentProviderChannelId ?? undefined,
    name: post.name, category: post.category ?? "Forum posts", description: post.description ?? "", type: 11, unread: 0, restricted: false,
    archived: post.threadArchived ?? false, messageCount: post.threadMessageCount ?? 0, lastMessageAt: activity && /^\d+$/.test(activity) ? new Date(snowflakeTime(activity)).toISOString() : undefined };
}
type ForumPage = { data: ReturnType<typeof postDto>[]; pagination: { hasMore: boolean; nextOffset: number | null; total?: number }; warning?: string; demo: false; originals?: { channelId: string; message: MessageData; cached?: boolean }[]; unavailableOriginals?: number; unavailableChannelIds?: string[] };

/** Uses the channel's own permitted thread search, which lists active and archived forum posts. */
export function createForumPosts(key?: string, readerFactory?: DiscordReaderFactory, changed?: (parentId: string) => void) {
  const pending = new Map<string, { accounts: string[]; controller: AbortController; promise: Promise<ForumPage> }>();
  const cache = new Map<string, { expires: number; page: ForumPage }>();
  let closed = false;
  const blocked = new Set<string>();
  const preferred = new Map<string, string>();
  const expired = new Map<string, { credential: string; until: number }>();
  return {
    async list(id: string, query: ForumQuery, includeOriginals = false): Promise<ForumPage> {
      if (closed || !key) throw new ForumError("Forum discovery is unavailable. Try again shortly.");
      const forum = await Channel.findOne({ _id: id, present: { $ne: false } }).lean();
      if (!forum || !forum.providerChannelId || !forumChannelTypes.includes(forum.channelType ?? -1)) throw new ForumError("Choose a forum or media channel.", 400);
      const memberships = await serverMemberships(String(forum.serverId));
      if (!memberships.length) throw new ForumError("Forum not found.", 404);
      const parents = await Channel.find({ providerChannelId: forum.providerChannelId, serverId: { $in: memberships.map(server => server._id) }, present: { $ne: false }, restricted: { $ne: true } }).lean();
      if (!parents.length) throw new ForumError("This forum is not readable with the connected accounts.", 403);
      const accountByServer = new Map(memberships.map(server => [String(server._id), String(server.accountId)]));
      const ids = [...new Set(parents.map(parent => accountByServer.get(String(parent.serverId))!))].sort();
      const requestKey = `${forum.providerChannelId}:${ids.join(",")}:${query.offset}:${query.limit}:${query.q}:${includeOriginals}`;
      const previous = cache.get(requestKey);
      if (previous && previous.expires > Date.now()) return previous.page;
      const active = pending.get(requestKey);
      if (active) return active.promise;
      if (pending.size >= 8) throw new ForumError("Other forum pages are loading. Retry shortly.");
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), includeOriginals ? 60000 : 15000);
      const read = async (): Promise<ForumPage> => {
        const actors = await Account.find({ _id: { $in: ids }, removing: { $ne: true }, status: { $in: ["online", "idle"] }, encryptedCredential: { $exists: true } }).select("+encryptedCredential").lean();
        actors.sort((a, b) => Number(String(b._id) === preferred.get(forum.providerChannelId!)) - Number(String(a._id) === preferred.get(forum.providerChannelId!)));
        let error = "Reconnect an account that can read this forum.";
        const denied = new Set<string>();
        for (const actor of actors) {
          const failure = expired.get(String(actor._id));
          if (failure && failure.until > Date.now() && failure.credential === actor.encryptedCredential) { error = "A saved Discord session has expired. Reconnect an account that can read this forum."; continue; }
          const parent = parents.find(parent => accountByServer.get(String(parent.serverId)) === String(actor._id));
          if (!parent || blocked.has(String(actor._id))) continue;
          const guard = async () => {
            if (closed || controller.signal.aborted) throw new ForumError("Forum loading was interrupted. Retry shortly.");
            const valid = await Promise.all([Account.exists({ _id: actor._id, removing: { $ne: true }, encryptedCredential: actor.encryptedCredential }),
              Channel.exists({ _id: parent._id, present: { $ne: false }, restricted: { $ne: true } }), Server.exists({ _id: parent.serverId, active: true })]);
            if (closed || blocked.has(String(actor._id)) || controller.signal.aborted || valid.some(value => !value)) throw new ForumError("Account connection changed. Refresh the forum.");
          };
          try {
            await guard();
            const session = JSON.parse(decryptCredential(actor.encryptedCredential!, key)) as DiscordSession;
            const checkNetwork = async () => { if (closed || controller.signal.aborted) throw new ForumError("Forum loading was interrupted. Retry shortly."); };
            const get = readerFactory ? readerFactory(session, checkNetwork) : discordReader(session, checkNetwork, 0, fetch, undefined, controller.signal);
            const params = new URLSearchParams({ sort_by: "last_message_time", sort_order: "desc", limit: String(query.limit), offset: String(query.offset), ...(query.q ? { name: query.q } : {}) });
            const raw = await abortable(get(`/channels/${forum.providerChannelId}/threads/search?${params}`), controller.signal);
            if ((raw as { code?: unknown })?.code === 110000) throw new ForumError("Discord is preparing this forum's search index. Retry shortly.");
            const result = parseForumPage(raw, forum.providerChannelId!);
            await guard();
            if (result.threads.length) await Channel.bulkWrite(result.threads.map(thread => ({ updateOne: { filter: { serverId: parent.serverId, providerChannelId: thread.id }, update: {
              $set: { name: thread.name, category: forum.name, description: thread.topic ?? "", channelType: 11, parentProviderChannelId: forum.providerChannelId, present: true,
                providerLastMessageId: thread.last_message_id ?? null, threadArchived: thread.thread_metadata?.archived ?? false, threadMessageCount: thread.message_count ?? 0 },
              $setOnInsert: { active: false, restricted: false },
            }, upsert: true } })));
            // Drain storage writes before disconnect cleanup; a slow successful write remains usable.
            if (closed || (controller.signal.aborted && !await Account.exists({ _id: actor._id, removing: { $ne: true }, encryptedCredential: actor.encryptedCredential }))) throw new ForumError("Account connection changed. Refresh the forum.");
            const posts = await Channel.find({ serverId: parent.serverId, providerChannelId: { $in: result.threads.map(thread => thread.id) }, present: { $ne: false }, ...(includeOriginals ? {} : { restricted: { $ne: true } }) }).lean();
            const byId = new Map(posts.map(post => [post.providerChannelId, post]));
            const originals: NonNullable<ForumPage["originals"]> = [];
            let unavailableOriginals = 0;
            const unavailableChannelIds: string[] = [];
            if (includeOriginals) {
              const saved = await OpportunityOriginal.find({ providerChannelId: { $in: result.threads.map(thread => thread.id) }, expiresAt: { $gt: new Date() } }).lean();
              const cachedByChannel = new Map(saved.map(row => [row.providerChannelId, row]));
              const supplied = (raw as { first_messages?: unknown }).first_messages;
              const firstMessages = Array.isArray(supplied) ? supplied : supplied && typeof supplied === "object" ? Object.values(supplied) : [];
              for (const thread of result.threads) {
                const post = byId.get(thread.id); if (!post) continue;
                const first = firstMessages.find(value => value && typeof value === "object" && ((value as { channel_id?: unknown }).channel_id === thread.id || (value as { id?: unknown }).id === thread.id));
                try {
                  let rawOriginal = first;
                  const saved = cachedByChannel.get(thread.id);
                  if (!rawOriginal && !post.restricted && saved?.activityId === (thread.last_message_id ?? thread.id)) {
                    const parsed = messageSchema.safeParse(saved.raw);
                    if (parsed.success) { originals.push({ channelId: String(post._id), message: parsed.data, cached: true }); continue; }
                  }
                  if (!rawOriginal || post.restricted) {
                    const suppliedId = first && typeof first === "object" ? (first as { id?: unknown }).id : undefined;
                    const starterId = typeof suppliedId === "string" && /^\d{5,22}$/.test(suppliedId) ? suppliedId : thread.id;
                    const around = parse(z.array(messageSchema).max(1), await abortable(get(`/channels/${thread.id}/messages?around=${starterId}&limit=1`), controller.signal));
                    rawOriginal = around.find(message => message.id === starterId);
                    if (!rawOriginal) { unavailableOriginals++; unavailableChannelIds.push(String(post._id)); continue; }
                    await guard();
                    await Channel.updateOne({ _id: post._id }, { $set: { restricted: false }, $unset: { restrictedUntil: 1 } });
                  }
                  const original = parse(messageSchema, rawOriginal);
                  originals.push({ channelId: String(post._id), message: original });
                } catch (failure) {
                  if (!(failure instanceof DiscordReadError) || ![403, 404].includes(failure.status)) throw failure;
                  unavailableOriginals++;
                  unavailableChannelIds.push(String(post._id));
                  if (failure.status === 403) { await guard(); await Channel.updateOne({ _id: post._id }, { $set: { restricted: true, restrictedUntil: new Date(Date.now() + 300000) } }); }
                }
              }
              await guard();
              if (!originals.length && result.threads.length && actor !== actors.at(-1)) continue;
            }
            const next = query.offset + result.threads.length;
            preferred.set(forum.providerChannelId!, String(actor._id));
            if (result.threads.length && !includeOriginals) changed?.(forum.providerChannelId!);
            return { data: result.threads.flatMap(thread => { const post = byId.get(thread.id); return post ? [postDto(post)] : []; }),
              pagination: { hasMore: result.has_more && next <= 9975, nextOffset: result.has_more && next <= 9975 ? next : null, total: result.total_results }, demo: false,
              ...(includeOriginals ? { originals, unavailableOriginals, unavailableChannelIds } : {}) };
          } catch (failure) {
            if (failure instanceof DiscordReadError && failure.status === 401) expired.set(String(actor._id), { credential: actor.encryptedCredential!, until: Date.now() + 60000 });
            if (closed || controller.signal.aborted) throw new ForumError("Forum loading took too long. Retry shortly.");
            if (failure instanceof DiscordReadError && [403, 404].includes(failure.status)) {
              denied.add(String(parent.serverId));
              try { await guard(); await Channel.updateMany({ serverId: parent.serverId, $or: [{ _id: parent._id }, { parentProviderChannelId: forum.providerChannelId }] }, { $set: { restricted: true, restrictedUntil: new Date(Date.now() + 300000) } }); changed?.(forum.providerChannelId!); } catch {}
              error = "Discord denied access to this forum's posts.";
            } else error = failure instanceof ForumError ? failure.message : failure instanceof DiscordReadError && failure.status === 401
              ? "A saved Discord session has expired. Reconnect an account that can read this forum."
              : "Could not refresh forum posts from Discord. Retry shortly.";
          }
        }
        if (includeOriginals) throw new ForumError(error);
        const allowed = parents.filter(parent => !denied.has(String(parent.serverId))).map(parent => parent.serverId);
        if (!allowed.length) throw new ForumError("This forum is not readable with the connected accounts.", 403);
        const cached = await Channel.find({ serverId: { $in: allowed }, parentProviderChannelId: forum.providerChannelId, channelType: 11, restricted: { $ne: true }, present: { $ne: false } }).sort({ providerLastMessageId: -1, _id: -1 }).lean();
        const unique = [...new Map(cached.filter(post => post.name.toLowerCase().includes(query.q.toLowerCase())).map(post => [post.providerChannelId, post])).values()];
        const items = unique.slice(query.offset, query.offset + query.limit);
        if (!items.length) throw new ForumError(error);
        return { data: items.map(postDto), pagination: { hasMore: unique.length > query.offset + query.limit, nextOffset: unique.length > query.offset + query.limit ? query.offset + query.limit : null }, warning: error, demo: false };
      };
      const promise = read().then(page => {
        if (!includeOriginals && !closed && !controller.signal.aborted) { if (cache.size >= 1000) cache.delete(cache.keys().next().value!); cache.set(requestKey, { expires: Date.now() + (page.warning ? 3000 : 10000), page }); }
        return page;
      }).finally(() => { clearTimeout(timeout); pending.delete(requestKey); });
      pending.set(requestKey, { accounts: ids, controller, promise });
      return promise;
    },
    async disconnect(id: string) { blocked.add(id); expired.delete(id); for (const [forum, actor] of preferred) if (actor === id) preferred.delete(forum); cache.clear(); const active = [...pending.values()].filter(entry => entry.accounts.includes(id)); for (const entry of active) entry.controller.abort(); await Promise.allSettled(active.map(entry => entry.promise)); },
    async close() { closed = true; cache.clear(); expired.clear(); preferred.clear(); for (const entry of pending.values()) entry.controller.abort(); await Promise.allSettled([...pending.values()].map(entry => entry.promise)); },
  };
}
