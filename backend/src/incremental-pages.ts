import { z } from "zod";
import { DiscordReadError, type DiscordGet } from "./discord-reader.js";
import { messageSchema, parse, type MessageData } from "./scan-engine.js";
import { afterSnowflake, scanReadWindow, SCAN_WINDOW_EXPIRED_MESSAGE } from "./scan-window.js";

export const higherCursor = (...ids: (string | null | undefined)[]) => ids.filter((id): id is string => !!id && /^\d+$/.test(id)).reduce((highest, id) => BigInt(id) > BigInt(highest) ? id : highest, "0");

/** Commit each contiguous page before advancing. A future message never advances the saved cursor. */
export async function readIncrementalPages(options: {
  get: DiscordGet; channelId: string; cursor?: string | null; until: Date; pageSize: number; maxPages: number;
  checkpoint: () => Promise<void>; request: () => Promise<void>;
  beforeRequest?: () => Promise<void>;
  commit: (messages: MessageData[], cursor: string, done: boolean) => Promise<void>;
  clock?: () => Date;
}) {
  const clock = options.clock ?? (() => new Date());
  let cursor = options.cursor ?? "0";
  let saved = 0;
  for (let page = 0; page < options.maxPages; page++) {
    await options.checkpoint();
    const window = scanReadWindow(options.until, clock());
    if (window.since > window.until) throw new DiscordReadError(409, SCAN_WINDOW_EXPIRED_MESSAGE);
    cursor = higherCursor(cursor, afterSnowflake(window.since));
    await options.beforeRequest?.();
    await options.request();
    const raw = parse(z.array(messageSchema).max(options.pageSize), await options.get(`/channels/${options.channelId}/messages?limit=${options.pageSize}&after=${cursor}`));
    await options.checkpoint();
    const received = scanReadWindow(options.until, clock());
    if (received.since > received.until) throw new DiscordReadError(409, SCAN_WINDOW_EXPIRED_MESSAGE);
    const newer = raw.filter((message) => BigInt(message.id) > BigInt(cursor));
    if (raw.length && !newer.length) throw new DiscordReadError(502, "Discord returned a message page that did not advance. The saved cursor was retained.");
    const inSnapshot = newer.filter((message) => Date.parse(message.timestamp) <= received.until.getTime());
    const messages = inSnapshot.filter((message) => Date.parse(message.timestamp) >= received.since.getTime());
    const next = higherCursor(cursor, ...inSnapshot.map((message) => message.id));
    const done = raw.length < options.pageSize || newer.some((message) => Date.parse(message.timestamp) > received.until.getTime());
    await options.commit(messages, next, done);
    cursor = next; saved += messages.length;
    if (done) return { cursor, done: true, messages: saved };
  }
  return { cursor, done: false, messages: saved };
}
