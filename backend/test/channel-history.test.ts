import { afterEach, describe, expect, it, vi } from "vitest";
import { Types } from "mongoose";
import { Account, Channel, IndexedMessage, Server } from "../src/models/domain.js";
import { createChannelHistory } from "../src/channel-history.js";
import { encryptCredential } from "../src/credential-vault.js";
import { afterSnowflake } from "../src/scan-window.js";
import { DiscordReadError } from "../src/discord-reader.js";

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
function fixture() {
  const key = Buffer.alloc(32, 1).toString("base64");
  const actors = ["empty", "readable"].map(name => ({ _id: new Types.ObjectId(), encryptedCredential: encryptCredential(JSON.stringify({ authorization: name }), key) }));
  const servers = actors.map(() => ({ _id: new Types.ObjectId() }));
  const sources = servers.map((server, index) => ({ _id: new Types.ObjectId(), serverId: server._id, accountId: actors[index]._id }));
  vi.spyOn(Account, "find").mockReturnValue({ select: () => ({ sort: () => ({ lean: async () => [...actors] }) }) } as never);
  vi.spyOn(Server, "find").mockImplementation((query: unknown) => ({ select: () => ({ lean: async () => [servers[actors.findIndex(actor => String(actor._id) === String((query as { accountId: unknown }).accountId))]] }) }) as never);
  vi.spyOn(Channel, "findOne").mockImplementation((query: unknown) => ({ select: () => ({ lean: async () => sources.find(source => (query as { serverId: { $in: Types.ObjectId[] } }).serverId.$in.some(id => String(id) === String(source.serverId))) }) }) as never);
  vi.spyOn(Account, "exists").mockResolvedValue({ _id: actors[0]._id });
  vi.spyOn(Server, "exists").mockResolvedValue({ _id: servers[0]._id });
  vi.spyOn(Channel, "exists").mockResolvedValue({ _id: sources[0]._id });
  const write = vi.spyOn(IndexedMessage, "bulkWrite").mockResolvedValue({} as never);
  const cursorWrite = vi.spyOn(Channel, "updateOne");
  const history = Array.from({ length: 350 }, (_, index) => {
    const time = Date.now() - 600000 + index * 1000;
    return { id: (BigInt(afterSnowflake(new Date(time))) + 1n).toString(), timestamp: new Date(time).toISOString(), content: `Synthetic ${index}`, author: { id: "123456", username: "fixture" } };
  });
  const options = { providerChannelId: "20001", sources, accountIds: actors.map(actor => actor._id), limit: 100 };
  return { key, actors, sources, write, cursorWrite, history, options };
}

describe("viewing channel history", () => {
  it("loads latest messages through a readable account, coalesces requests, and never advances scanner cursors", async () => {
    const f = fixture();
    const paths: string[] = [];
    const service = createChannelHistory(f.key, session => async path => {
      paths.push(path);
      if (session.authorization === "empty") return [];
      const url = new URL(path, "https://discord.com");
      return f.history.filter(message => BigInt(message.id) < BigInt(url.searchParams.get("before")!)).slice(-Number(url.searchParams.get("limit"))).toReversed();
    });
    try {
      const results = await Promise.all([service.refresh(f.options), service.refresh(f.options)]);
      expect(results[0]).toMatchObject({ checked: true, hasMore: true }); expect(results[1]).toEqual(results[0]);
      expect(paths).toHaveLength(2); expect(paths.every(path => path.includes("before="))).toBe(true);
      expect(f.write).toHaveBeenCalledTimes(1);
      const writes = f.write.mock.calls[0][0] as unknown as { updateOne: { filter: { providerMessageId: string } } }[];
      expect(writes).toHaveLength(100);
      expect(new Set(writes.map(write => write.updateOne.filter.providerMessageId))).toEqual(new Set(f.history.slice(-100).map(message => message.id)));
      expect(f.cursorWrite).not.toHaveBeenCalled();
      await service.refresh(f.options); expect(paths).toHaveLength(2);
    } finally { await service.close(); }
  });
  it("fetches contiguous older pages across provider limits and filters expired/future records", async () => {
    const f = fixture();
    const service = createChannelHistory(f.key, session => async path => {
      if (session.authorization === "empty") return [];
      const url = new URL(path, "https://discord.com");
      return f.history.filter(message => BigInt(message.id) < BigInt(url.searchParams.get("before")!)).slice(-Number(url.searchParams.get("limit"))).toReversed();
    });
    try {
      const boundary = f.history[250];
      const result = await service.refresh({ ...f.options, before: `${Date.parse(boundary.timestamp)}:${boundary.id}`, limit: 137 });
      expect(result).toMatchObject({ checked: true, hasMore: true });
      const ids = f.write.mock.calls.flatMap(call => (call[0] as unknown as { updateOne: { filter: { providerMessageId: string } } }[]).map(write => write.updateOne.filter.providerMessageId));
      expect(new Set(ids)).toEqual(new Set(f.history.slice(113, 250).map(message => message.id)));
      expect(ids).toHaveLength(137);
      f.write.mockClear();
      const expiredTime = Date.now() - 25 * 3600000;
      f.history.splice(0, f.history.length, { ...f.history[0], id: afterSnowflake(new Date(expiredTime)), timestamp: new Date(expiredTime).toISOString() });
      expect(await service.refresh({ ...f.options, limit: 99 })).toEqual({ checked: true, hasMore: false });
      expect(f.write).not.toHaveBeenCalled();
    } finally { await service.close(); }
  });
  it("reports transient errors and drains an interrupted read before disconnect cleanup", async () => {
    const f = fixture();
    let release = () => {};
    let entered = false;
    let broken = true;
    const service = createChannelHistory(f.key, session => async () => {
      if (broken) throw new DiscordReadError(502, "Synthetic network interruption");
      if (session.authorization === "empty") return [];
      entered = true;
      await new Promise<void>(resolve => { release = resolve; });
      return [f.history[0]];
    });
    try {
      expect((await service.refresh(f.options)).error).toMatch(/refresh/);
      expect(f.write).not.toHaveBeenCalled();
      broken = false;
      const pending = service.refresh({ ...f.options, limit: 99 });
      for (let turn = 0; turn < 100 && !entered; turn++) await new Promise(resolve => setTimeout(resolve, 1));
      expect(entered).toBe(true);
      await service.disconnect(String(f.actors[1]._id)); release();
      expect((await pending).error).toBeTruthy(); expect(f.write).not.toHaveBeenCalled();
    } finally { release(); await service.close(); }
  });
  it("keeps a successfully committed page when the request deadline expires during a slow database write", async () => {
    vi.useFakeTimers();
    const f = fixture();
    let release = () => {};
    f.write.mockImplementationOnce(async () => { await new Promise<void>(resolve => { release = resolve; }); return {} as never; });
    const service = createChannelHistory(f.key, session => async () => session.authorization === "empty" ? [] : f.history.slice(-100).toReversed());
    try {
      const pending = service.refresh(f.options);
      for (let turn = 0; turn < 100 && !f.write.mock.calls.length; turn++) await Promise.resolve();
      expect(f.write).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(15001); release();
      expect(await pending).toMatchObject({ checked: true, hasMore: true, oldestId: f.history[250].id });
      expect((await pending).error).toBeUndefined();
      expect(f.cursorWrite).not.toHaveBeenCalled();
    } finally { release(); await service.close(); }
  });
  it.each([true, false])("records a denied membership and uses another account even when persisting access succeeds=%s", async persist => {
    const f = fixture();
    if (persist) f.cursorWrite.mockResolvedValue({ modifiedCount: 1 } as never);
    else f.cursorWrite.mockRejectedValue(new Error("Synthetic database outage"));
    const changed = vi.fn();
    const service = createChannelHistory(f.key, session => async () => {
      if (session.authorization === "empty") throw new DiscordReadError(403, "Synthetic permission denial");
      return [f.history.at(-1)!];
    }, changed);
    try {
      expect(await service.refresh(f.options)).toMatchObject({ checked: true, hasMore: false, deniedIds: [String(f.sources[0]._id)] });
      expect(f.cursorWrite).toHaveBeenCalledWith({ _id: f.sources[0]._id }, { $set: { restricted: true, restrictedUntil: expect.any(Date) } });
      if (persist) expect(changed).toHaveBeenCalledWith("20001");
      else expect(changed).not.toHaveBeenCalled();
      const writes = f.write.mock.calls[0][0] as unknown as { updateOne: { filter: { channelId: Types.ObjectId } } }[];
      expect(writes.every(write => String(write.updateOne.filter.channelId) === String(f.sources[1]._id))).toBe(true);
    } finally { await service.close(); }
  });
});
