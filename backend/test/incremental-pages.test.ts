import { describe, expect, it, vi } from "vitest";
import { higherCursor, readIncrementalPages } from "../src/incremental-pages.js";
import { afterSnowflake } from "../src/scan-window.js";

const until = new Date("2026-11-12T12:00:00Z");
const make = (timestamp: string) => ({ id: (BigInt(afterSnowflake(new Date(timestamp))) + 1n).toString(), timestamp, content: "test", author: { username: "test" } });
const messages = [make("2026-11-12T10:00:00Z"), make("2026-11-12T10:01:00Z"), make("2026-11-12T10:02:00Z")];
function fixture() {
  const saved: string[] = []; let cursor = "0";
  const get = vi.fn(async (path: string) => { const url = new URL(path, "https://discord.com"); return messages.filter((message) => BigInt(message.id) > BigInt(url.searchParams.get("after")!)).slice(0, Number(url.searchParams.get("limit"))).reverse(); });
  const commit = vi.fn(async (batch: typeof messages, next: string) => { saved.push(...batch.map((message) => message.id)); cursor = next; });
  return { get, commit, saved, cursor: () => cursor, options: { get, commit, channelId: "20001", until, clock: () => until, pageSize: 2, maxPages: 5, checkpoint: async () => {}, request: async () => {} } };
}
describe("incremental message pages", () => {
  it("walks contiguous after pages and never downloads already committed messages", async () => {
    const f = fixture();
    const first = await readIncrementalPages(f.options);
    expect(first).toMatchObject({ done: true, messages: 3, cursor: messages[2].id });
    expect(new Set(f.saved).size).toBe(3);
    expect(f.get).toHaveBeenCalledTimes(2);
    const second = await readIncrementalPages({ ...f.options, cursor: f.cursor() });
    expect(second.messages).toBe(0);
    expect(f.saved).toHaveLength(3);
  });
  it("resumes from the exact last committed page after a page budget", async () => {
    const f = fixture();
    const first = await readIncrementalPages({ ...f.options, maxPages: 1 });
    expect(first).toMatchObject({ done: false, cursor: messages[1].id });
    const next = await readIncrementalPages({ ...f.options, cursor: first.cursor });
    expect(next).toMatchObject({ done: true, messages: 1, cursor: messages[2].id });
    expect(new Set(f.saved).size).toBe(3);
  });
  it("retains the old cursor when storage fails so the page can be retried", async () => {
    const f = fixture();
    await expect(readIncrementalPages({ ...f.options, commit: async () => { throw new Error("storage failed"); } })).rejects.toThrow("storage failed");
    expect(f.cursor()).toBe("0");
    expect((await readIncrementalPages(f.options)).messages).toBe(3);
  });
  it("does not advance beyond messages newer than the job snapshot", async () => {
    const f = fixture();
    const future = make("2026-11-12T12:00:01Z");
    const get = vi.fn(async () => [future, messages[2]]);
    const first = await readIncrementalPages({ ...f.options, get });
    expect(first).toMatchObject({ done: true, cursor: messages[2].id });
    expect(f.saved).not.toContain(future.id);
  });
  it("drops messages that expire during a slow request", async () => {
    const f = fixture(); let now = until;
    const expiring = make("2026-11-11T12:00:00.500Z");
    const get = async () => { now = new Date(until.getTime() + 1000); return [messages[0], expiring]; };
    await readIncrementalPages({ ...f.options, get, clock: () => now, maxPages: 1 });
    expect(f.saved).toEqual([messages[0].id]);
  });
  it("rejects an expired job without making a request", async () => {
    const f = fixture();
    await expect(readIncrementalPages({ ...f.options, until: new Date("2026-10-01T12:00:00Z") })).rejects.toThrow("window has expired");
    expect(f.get).not.toHaveBeenCalled();
  });
  it("requests and stores only the last 24 hours even with an older saved cursor", async () => {
    const f = fixture();
    const expired = make("2026-11-11T11:59:59.999Z");
    const boundary = make("2026-11-11T12:00:00.000Z");
    const get = vi.fn(async (_path: string) => [messages[0], boundary, expired]);
    await readIncrementalPages({ ...f.options, cursor: expired.id, get, pageSize: 3, maxPages: 1 });
    const query = new URL(get.mock.calls[0][0]!, "https://discord.com");
    expect(query.searchParams.get("after")).toBe(afterSnowflake(new Date("2026-11-11T12:00:00Z")));
    expect(f.saved).toEqual([messages[0].id, boundary.id]);
  });
  it("rejects a non-advancing response rather than looping or losing the cursor", async () => {
    const f = fixture();
    await expect(readIncrementalPages({ ...f.options, cursor: messages[2].id, get: async () => [messages[0]] })).rejects.toThrow("did not advance");
    expect(f.commit).not.toHaveBeenCalled();
  });
  it("compares snowflakes without losing integer precision", () => {
    expect(higherCursor("1234567890123456789", "1234567890123456790")).toBe("1234567890123456790");
  });
  it("checks the scheduling slice before counting or fetching a page", async () => {
    const f = fixture(); const request = vi.fn(async () => {});
    await expect(readIncrementalPages({ ...f.options, request, beforeRequest: async () => { throw new Error("Yield"); } })).rejects.toThrow("Yield");
    expect(request).not.toHaveBeenCalled(); expect(f.get).not.toHaveBeenCalled(); expect(f.commit).not.toHaveBeenCalled();
  });
  it("can yield after a committed page and resume exactly at that page's cursor", async () => {
    const f = fixture(); let requests = 0;
    await expect(readIncrementalPages({ ...f.options, beforeRequest: async () => { if (++requests > 1) throw new Error("Yield"); } })).rejects.toThrow("Yield");
    expect(f.cursor()).toBe(messages[1].id);
    expect((await readIncrementalPages({ ...f.options, cursor: f.cursor() })).messages).toBe(1);
    expect(new Set(f.saved).size).toBe(3);
  });
});
