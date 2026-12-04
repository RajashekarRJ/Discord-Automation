import { describe, expect, it, vi } from "vitest";
import { forumQuery, parseForumPage } from "../src/forum-posts.js";
import { discordReader } from "../src/discord-reader.js";

describe("forum post discovery", () => {
  it("accepts active and archived public posts and preserves their metadata", () => {
    const page = parseForumPage({ threads: [
      { id: "20001", name: "Active post", type: 11, parent_id: "10001", message_count: 20, thread_metadata: { archived: false } },
      { id: "20002", name: "Archived post", type: 11, parent_id: "10001", thread_metadata: { archived: true, archive_timestamp: "2026-10-28T00:00:00+00:00" } },
    ], has_more: true, total_results: 35 }, "10001");
    expect(page.threads).toHaveLength(2); expect(page.threads[1].thread_metadata?.archived).toBe(true); expect(page.total_results).toBe(35);
  });
  it("rejects cross-forum posts, wrong types, and non-advancing pages", () => {
    expect(() => parseForumPage({ threads: [{ id: "20001", name: "Other forum", type: 11, parent_id: "99999" }], has_more: false }, "10001")).toThrow("unexpected forum");
    expect(() => parseForumPage({ threads: [{ id: "20001", name: "Text channel", type: 0, parent_id: "10001" }], has_more: false }, "10001")).toThrow("unexpected forum");
    expect(() => parseForumPage({ threads: [], has_more: true }, "10001")).toThrow("did not advance");
  });
  it("bounds search and pagination input", () => {
    expect(forumQuery.parse({})).toEqual({ offset: 0, limit: 25, q: "" });
    for (const input of [{ offset: -1 }, { offset: 10000 }, { limit: 26 }, { q: "a".repeat(101) }, { arbitrary: true }]) expect(forumQuery.safeParse(input).success).toBe(false);
  });
  it("allows read-only forum search while rejecting thread mutations", async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response('{"threads":[],"has_more":false}'));
    const get = discordReader({ authorization: "synthetic-session" }, async () => {}, 0, transport, async () => {});
    await expect(get("/channels/10001/threads/search?sort_by=last_message_time&limit=25&offset=0")).resolves.toEqual({ threads: [], has_more: false });
    expect(transport.mock.calls[0][1]?.method).toBe("GET");
    await expect(get("/channels/10001/threads")).rejects.toMatchObject({ status: 400 });
    await expect(get("https://untrusted.invalid/channels/10001/threads/search")).rejects.toMatchObject({ status: 400 });
  });
});
