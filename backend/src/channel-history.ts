import { z } from "zod";
import type { Types } from "mongoose";
import { Account, Channel, IndexedMessage, Server } from "./models/domain.js";
import { decryptCredential } from "./credential-vault.js";
import type { DiscordSession } from "./account-import.js";
import { abortable, discordReader, DiscordReadError, type DiscordReaderFactory } from "./discord-reader.js";
import { messageSchema, parse, type MessageData } from "./scan-engine.js";
import { messageAuthorFields } from "./message-authors.js";
import { messageContentFields } from "./message-content.js";
import { afterSnowflake, scanWindow } from "./scan-window.js";

export interface ChannelHistoryResult { checked: boolean; hasMore: boolean; error?: string; oldestId?: string; newestId?: string; deniedIds?: string[]; messages?: MessageData[]; windowEndAt?: string; sourceId?: string }
const refreshDeadline = Symbol("channel refresh deadline");
interface HistoryRequest {
  providerChannelId: string;
  sources: { _id: Types.ObjectId; serverId: Types.ObjectId; accountId: Types.ObjectId }[];
  accountIds: Types.ObjectId[];
  before?: string;
  after?: string;
  until?: string;
  limit: number;
  /** Read an opened conversation directly; older bodies must never enter MongoDB or the result cache. */
  source?: "discord";
  /** A single-message proof allows profiles for authors outside the stored retention window. */
  messageId?: string;
}

/** Open conversations read directly from Discord; retained API pages can also fill MongoDB's one-day cache.
 * Neither mode advances the scanner's contiguous cursor: unseen gaps must still be backfilled. */
export function createChannelHistory(key?: string, readerFactory?: DiscordReaderFactory, onAccessChange?: (providerChannelId: string) => void) {
  const cache = new Map<string, { expires: number; result: ChannelHistoryResult }>();
  const pending = new Map<string, { accounts: string[]; controller: AbortController; promise: Promise<ChannelHistoryResult> }>();
  const preferred = new Map<string, string>();
  let closed = false;

  async function read(options: HistoryRequest, controller: AbortController): Promise<ChannelHistoryResult> {
    if (!key) return { checked: false, hasMore: false, error: "Message refresh is not configured." };
    const actors = await Account.find({ _id: { $in: options.accountIds }, removing: { $ne: true }, status: { $in: ["online", "idle"] }, encryptedCredential: { $exists: true } })
      .select("+encryptedCredential").sort({ _id: 1 }).lean();
    if (!actors.length) return { checked: false, hasMore: false, error: "Reconnect an account that can read this channel." };
    let checked = false;
    let error: string | undefined;
    const deniedIds: string[] = [];
    const result = (fields: ChannelHistoryResult): ChannelHistoryResult => ({ ...fields, ...(deniedIds.length ? { deniedIds: [...deniedIds] } : {}) });
    const first = preferred.get(options.providerChannelId);
    actors.sort((a, b) => Number(String(b._id) === first) - Number(String(a._id) === first));
    for (const actor of actors) {
      if (closed || controller.signal.aborted) break;
      // The route already authorized these memberships. Revalidate before saving or returning bodies,
      // rather than repeating the same MongoDB lookups for every network checkpoint.
      const target = options.sources.find(source => String(source.accountId) === String(actor._id));
      if (!target) continue;
      const checkpoint = async () => {
        if (closed || controller.signal.aborted) throw new Error("Account connection changed.");
        const valid = await Promise.all([Account.exists({ _id: actor._id, removing: { $ne: true }, encryptedCredential: actor.encryptedCredential }),
          Channel.exists({ _id: target._id, present: { $ne: false }, restricted: { $ne: true } }), Server.exists({ _id: target.serverId, active: true })]);
        if (closed || controller.signal.aborted || valid.some(value => !value)) throw new Error("Account connection changed.");
      };
      const networkCheckpoint = async () => {
        if (closed || controller.signal.aborted) throw new Error("Account connection changed.");
      };
      let saved = 0;
      let hasMore = false;
      let oldestId: string | undefined;
      let newestId: string | undefined;
      const messages: MessageData[] = [];
      let windowEndAt: string | undefined;
      try {
        const session = JSON.parse(decryptCredential(actor.encryptedCredential!, key)) as DiscordSession;
        const get = readerFactory ? readerFactory(session, networkCheckpoint) : discordReader(session, networkCheckpoint, 0, fetch, undefined, controller.signal);
        const window = scanWindow();
        const until = options.until ? new Date(Math.min(Date.parse(options.until), window.until.getTime())) : window.until;
        windowEndAt = until.toISOString();
        const newer = !!options.after;
        let anchor = (options.after ?? options.before)?.split(":")[1];
        // An exclusive upper bound includes every snowflake in the snapshot's last millisecond.
        anchor ??= (BigInt(afterSnowflake(new Date(until.getTime() + 1))) + 1n).toString();
        let remaining = options.limit;
        for (let page = 0; page < 2 && remaining > 0; page++) {
          await networkCheckpoint();
          const size = options.messageId ? 1 : Math.min(100, remaining);
          // User sessions can read message lists even when the single-message endpoint returns 403.
          const path = options.messageId ? `/channels/${options.providerChannelId}/messages?around=${options.messageId}&limit=1` : `/channels/${options.providerChannelId}/messages?limit=${size}&${newer ? "after" : "before"}=${anchor}`;
          const response = await abortable(get(path), controller.signal);
          const received: MessageData[] = parse(z.array(messageSchema).max(size), response);
          // A deleted target may return its neighbour. That cannot establish an exact author/post proof.
          const raw = options.messageId ? received.filter(message => message.id === options.messageId) : received;
          await networkCheckpoint();
          const advancing = raw.filter(message => newer ? BigInt(message.id) > BigInt(anchor!) : BigInt(message.id) < BigInt(anchor!));
          if (raw.length && advancing.length !== raw.length) throw new DiscordReadError(502, "Discord returned a repeated message page.");
          const bounds = scanWindow();
          const valid = advancing.filter(message => (options.source === "discord" || Date.parse(message.timestamp) >= bounds.since.getTime()) && Date.parse(message.timestamp) <= until.getTime());
          if (valid.length) {
            await checkpoint();
            if (options.source === "discord") messages.push(...valid);
            else await IndexedMessage.bulkWrite(valid.map(message => ({ updateOne: {
            filter: { channelId: target._id, providerMessageId: message.id },
            update: { $set: { author: message.author.global_name || message.author.username, ...messageAuthorFields(message.author), ...messageContentFields(message), text: message.content, sentAt: new Date(message.timestamp) }, $setOnInsert: { previewOnly: true } }, upsert: true,
            } })));
          }
          if (closed || (controller.signal.aborted && controller.signal.reason !== refreshDeadline)) throw new Error("Account connection changed.");
          saved += valid.length;
          for (const message of valid) {
            if (!oldestId || BigInt(message.id) < BigInt(oldestId)) oldestId = message.id;
            if (!newestId || BigInt(message.id) > BigInt(newestId)) newestId = message.id;
          }
          checked = true;
          hasMore = !options.messageId && raw.length === size && advancing.every(message => newer ? Date.parse(message.timestamp) <= until.getTime() : options.source === "discord" || Date.parse(message.timestamp) >= bounds.since.getTime());
          if (!hasMore || controller.signal.aborted) break;
          anchor = advancing.reduce((id, message) => (newer ? BigInt(message.id) > BigInt(id) : BigInt(message.id) < BigInt(id)) ? message.id : id, advancing[0].id);
          remaining -= size;
        }
        // Empty HTTP 200 results can mean missing history permission; try another joined account.
        if (saved) {
          if (preferred.size >= 2000) preferred.delete(preferred.keys().next().value!);
          preferred.set(options.providerChannelId, String(actor._id));
          return result({ checked: true, hasMore, oldestId, newestId, ...(options.source === "discord" ? { messages, windowEndAt, sourceId: String(target._id) } : {}) });
        }
      } catch (failure) {
        if (failure instanceof DiscordReadError && [403, 404].includes(failure.status)) {
          deniedIds.push(String(target._id));
          if (preferred.get(options.providerChannelId) === String(actor._id)) preferred.delete(options.providerChannelId);
          try {
            await checkpoint();
            await Channel.updateOne({ _id: target._id }, { $set: { restricted: true, restrictedUntil: new Date(Date.now() + 300000) } });
            onAccessChange?.(options.providerChannelId);
          } catch { /* A failed catalog update must never expose the denied account's cached messages. */ }
        }
        error = failure instanceof DiscordReadError && failure.status === 401 ? "The connected Discord session needs reconnecting."
          : failure instanceof DiscordReadError && [403, 404].includes(failure.status) ? "Discord denied access to this channel's message history."
          : "Could not refresh this channel from Discord. Saved messages are preserved; retry shortly.";
        if (saved && !closed && (!controller.signal.aborted || controller.signal.reason === refreshDeadline)) return result({ checked: true, hasMore: true, error, oldestId, newestId, ...(options.source === "discord" ? { messages, windowEndAt, sourceId: String(target._id) } : {}) });
      }
    }
    if (controller.signal.aborted && !error) error = "Could not finish checking the connected accounts. Retry shortly.";
    return result({ checked, hasMore: false, ...(options.source === "discord" ? { messages: [], windowEndAt: options.until && Date.parse(options.until) < Date.now() ? options.until : new Date().toISOString() } : {}), ...(error ? { error } : !checked ? { error: "Could not refresh this channel. Reconnect an account with message history access." } : {}) });
  }

  return {
    async refresh(options: HistoryRequest): Promise<ChannelHistoryResult> {
      if (closed) return { checked: false, hasMore: false, error: "Message refresh is restarting. Try again shortly." };
      const ids = options.accountIds.map(String).sort();
      if (options.messageId && (!/^\d{5,22}$/.test(options.messageId) || options.source !== "discord")) return { checked: false, hasMore: false, error: "Choose a valid message." };
      const requestKey = `${options.providerChannelId}:${ids.join(",")}:${options.before ?? ""}:${options.after ?? ""}:${options.until ?? ""}:${options.limit}:${options.source ?? "indexed"}:${options.messageId ?? ""}`;
      const previous = cache.get(requestKey);
      if (previous && previous.expires > Date.now()) return previous.result;
      const running = pending.get(requestKey);
      if (running) return running.promise;
      if (pending.size >= 8) return { checked: false, hasMore: false, error: "Other channel pages are loading. Retry shortly." };
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(refreshDeadline), 15000);
      const promise = read(options, controller).catch((): ChannelHistoryResult => ({ checked: false, hasMore: false, error: "Could not refresh this channel from Discord. Try again shortly." }))
        .then(result => {
          if (cache.size >= 2000) { for (const [id, entry] of cache) if (entry.expires <= Date.now()) cache.delete(id); if (cache.size >= 2000) cache.delete(cache.keys().next().value!); }
          if (options.source !== "discord" && (!controller.signal.aborted || (controller.signal.reason === refreshDeadline && result.checked)) && !closed) cache.set(requestKey, { expires: Date.now() + (result.error ? 5000 : 10000), result });
          return result;
        }).finally(() => { clearTimeout(timeout); pending.delete(requestKey); });
      pending.set(requestKey, { accounts: ids, controller, promise });
      return promise;
    },
    async disconnect(accountId: string) {
      cache.clear();
      for (const [id, actor] of preferred) if (actor === accountId) preferred.delete(id);
      const active = [...pending.values()].filter(entry => entry.accounts.includes(accountId));
      for (const entry of active) entry.controller.abort();
      await Promise.all(active.map(entry => entry.promise));
    },
    async close() { closed = true; cache.clear(); preferred.clear(); for (const entry of pending.values()) entry.controller.abort(); await Promise.all([...pending.values()].map(entry => entry.promise)); },
  };
}
