import { afterEach, describe, expect, it, vi } from "vitest";
import { Types } from "mongoose";
import { Account, Channel, IndexedMessage, Server } from "../src/models/domain.js";
import { createChannelHistory } from "../src/channel-history.js";
import { discordMessagePage } from "../src/discord-message-page.js";
import { encryptCredential } from "../src/credential-vault.js";
import { afterSnowflake } from "../src/scan-window.js";
import { DiscordReadError } from "../src/discord-reader.js";

afterEach(() => vi.restoreAllMocks());
function fixture() {
  const key = Buffer.alloc(32, 2).toString("base64");
  const actors = ["empty", "readable"].map(name => ({ _id: new Types.ObjectId(), encryptedCredential: encryptCredential(JSON.stringify({ authorization: name }), key) }));
  const sources = actors.map(actor => ({ _id: new Types.ObjectId(), serverId: new Types.ObjectId(), accountId: actor._id }));
  vi.spyOn(Account, "find").mockReturnValue({ select: () => ({ sort: () => ({ lean: async () => [...actors] }) }) } as never);
  vi.spyOn(Account, "exists").mockResolvedValue({ _id: actors[0]._id });
  vi.spyOn(Server, "exists").mockResolvedValue({ _id: sources[0].serverId });
  const access = vi.spyOn(Channel, "exists").mockResolvedValue({ _id: sources[0]._id });
  const write = vi.spyOn(IndexedMessage, "bulkWrite").mockResolvedValue({} as never);
  const cursorWrite = vi.spyOn(Channel, "updateOne").mockResolvedValue({} as never);
  const history = Array.from({ length: 350 }, (_, index) => {
    const time = Date.now() - 28 * 86400000 + index * 1000;
    return { id: (BigInt(afterSnowflake(new Date(time))) + 1n).toString(), timestamp: new Date(time).toISOString(), content: `Old synthetic ${index}`,
      author: { id: "123456", username: "fixture", avatar: null, discriminator: "0" },
      attachments: [{ id: "30001", filename: "sample.png", url: "https://cdn.discordapp.com/attachments/20001/30001/sample.png", content_type: "image/png" }] };
  });
  const options = { providerChannelId: "20001", sources, accountIds: actors.map(actor => actor._id), limit: 137, source: "discord" as const };
  const reader = (path: string) => {
    const url = new URL(path, "https://discord.com");
    const before = url.searchParams.get("before"), after = url.searchParams.get("after");
    const eligible = history.filter(message => (!before || BigInt(message.id) < BigInt(before)) && (!after || BigInt(message.id) > BigInt(after)));
    const size = Number(url.searchParams.get("limit"));
    return (after ? eligible.slice(0, size) : eligible.slice(-size)).toReversed();
  };
  return { key, actors, sources, access, write, cursorWrite, history, options, reader };
}

describe("on-demand Discord history outside MongoDB retention", () => {
  it("reads every older message across pages without storing bodies or changing scan cursors", async () => {
    const f = fixture();
    const service = createChannelHistory(f.key, session => async path => session.authorization === "empty" ? [] : f.reader(path));
    try {
      let before: string | undefined, until: string | undefined;
      const seen = new Set<string>();
      for (let round = 0; round < 5; round++) {
        const result = await service.refresh({ ...f.options, before, until });
        const page = discordMessagePage("channel", result, { limit: 137, before, until, source: "discord" });
        expect(page.source).toBe("discord"); expect(page.sync.checked).toBe(true);
        expect(page.pagination.windowStartAt).toBe("2015-01-01T00:00:00.000Z");
        for (const message of page.data) {
          expect(seen.has(message.providerMessageId)).toBe(false); seen.add(message.providerMessageId);
          expect(message.attachments).toHaveLength(1); expect(message.avatarUrl).toContain("cdn.discordapp.com");
        }
        until ??= page.pagination.windowEndAt;
        if (!page.pagination.hasMore) break;
        before = page.pagination.nextCursor!;
      }
      expect(seen).toEqual(new Set(f.history.map(message => message.id)));
      expect(f.write).not.toHaveBeenCalled(); expect(f.cursorWrite).not.toHaveBeenCalled();
    } finally { await service.close(); }
  });
  it("coalesces simultaneous reads but never caches older message bodies for subsequent requests", async () => {
    const f = fixture(); const read = vi.fn(async (path: string) => f.reader(path));
    const service = createChannelHistory(f.key, session => async path => session.authorization === "empty" ? [] : read(path));
    try {
      const [first, same] = await Promise.all([service.refresh(f.options), service.refresh(f.options)]);
      expect(first).toEqual(same); expect(read).toHaveBeenCalledTimes(2);
      await service.refresh(f.options); expect(read).toHaveBeenCalledTimes(4);
      expect(f.write).not.toHaveBeenCalled();
    } finally { await service.close(); }
  });
  it("catches up contiguous recent bursts from an old conversation without accepting future messages", async () => {
    const f = fixture(); const old = f.history.at(-1)!;
    const recent = Array.from({ length: 235 }, (_, index) => {
      const time = Date.now() - 3000 + index;
      return { ...old, id: (BigInt(afterSnowflake(new Date(time))) + 1n).toString(), timestamp: new Date(time).toISOString() };
    });
    f.history.push(...recent, { ...old, id: afterSnowflake(new Date(Date.now() + 86400000)), timestamp: new Date(Date.now() + 86400000).toISOString() });
    const service = createChannelHistory(f.key, session => async path => session.authorization === "empty" ? [] : f.reader(path));
    try {
      let after = `${Date.parse(old.timestamp)}:${old.id}`; const until = new Date().toISOString(); const seen: string[] = [];
      for (let round = 0; round < 5; round++) {
        const result = await service.refresh({ ...f.options, after, until });
        const page = discordMessagePage("channel", result, { limit: 137, after, until });
        seen.push(...page.data.map(message => message.providerMessageId));
        if (!page.pagination.hasMore) break;
        after = page.pagination.nextCursor!;
      }
      expect(new Set(seen)).toEqual(new Set(recent.map(message => message.id))); expect(seen).toHaveLength(235);
      expect(f.write).not.toHaveBeenCalled();
    } finally { await service.close(); }
  });
  it("verifies an exact old message for profiles and treats a deleted message separately from denied channel access", async () => {
    const f = fixture(); let deleted = false;
    const service = createChannelHistory(f.key, () => async path => {
      expect(path).toBe(`/channels/20001/messages?around=${f.history[0].id}&limit=1`);
      if (deleted) return [{ ...f.history[0], id: String(BigInt(f.history[0].id) + 1n) }];
      return [f.history[0]];
    });
    try {
      expect((await service.refresh({ ...f.options, limit: 1, messageId: f.history[0].id })).messages?.[0].author.id).toBe("123456");
      deleted = true;
      expect(await service.refresh({ ...f.options, limit: 1, messageId: f.history[0].id })).toMatchObject({ checked: true, messages: [], hasMore: false });
      expect(f.write).not.toHaveBeenCalled(); expect(f.cursorWrite).not.toHaveBeenCalled();
    } finally { await service.close(); }
  });
  it("does not return older bodies after the account is disconnected during an upstream read", async () => {
    const f = fixture(); let release = () => {}; let entered = false;
    const service = createChannelHistory(f.key, () => async () => {
      entered = true; await new Promise<void>(resolve => { release = resolve; }); return [f.history[0]];
    });
    try {
      const pending = service.refresh(f.options);
      for (let turn = 0; turn < 100 && !entered; turn++) await new Promise(resolve => setTimeout(resolve, 1));
      expect(entered).toBe(true); await service.disconnect(String(f.actors[0]._id)); release();
      const result = await pending;
      expect(result.messages ?? []).toHaveLength(0); expect(result.error).toBeTruthy(); expect(f.write).not.toHaveBeenCalled();
    } finally { release(); await service.close(); }
  });
});
