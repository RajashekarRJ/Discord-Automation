import { afterEach, describe, expect, it, vi } from "vitest";
import { Types } from "mongoose";
import { Account } from "../src/models/domain.js";
import { encryptCredential } from "../src/credential-vault.js";
import { createProfileActions } from "../src/profile-actions.js";
import { connectionUrl, profileBadges, publicConnections, relationshipFor } from "../src/profile-details.js";
import { createMemberPresence, parsePresence, type PresenceSocket } from "../src/member-presence.js";

afterEach(() => vi.restoreAllMocks());
describe("public connection details", () => {
  it("only exposes public validated connections and constructs fixed-host links", () => {
    const result = publicConnections([{ id: "1", type: "github", name: "example", verified: true }, { id: "2", type: "twitch", name: "hidden", visibility: 0 },
      { id: "12345", type: "roblox", name: "ExamplePlayer" }, { id: "4", type: "other", name: "Other", url: "https://evil.test" }, { malformed: true }]);
    expect(result).toHaveLength(3); expect(result[0].url).toBe("https://github.com/example");
    expect(result[1].url).toBe("https://www.roblox.com/users/12345/profile"); expect(result[2].url).toBeUndefined();
    expect(connectionUrl("github", "1", "name?redirect=evil.test")).toBe("https://github.com/name%3Fredirect%3Devil.test");
    expect(profileBadges([{ id: "badge", description: "Real badge", icon: "0123456789abcdef0123456789abcdef" }, { id: "bad", description: "bad", icon: "https://evil.test" }])).toHaveLength(1);
  });
  it.each([[1, "friend"], [2, "blocked"], [3, "incoming"], [4, "outgoing"]])("maps relationship %s accurately", (type, state) => {
    expect(relationshipFor([{ id: "12345", type }], "12345")).toBe(state);
  });
  it("distinguishes no relationship from an unavailable response", () => { expect(relationshipFor([], "12345")).toBe("none"); expect(relationshipFor(null, "12345")).toBe("unavailable"); });
});

class Socket implements PresenceSocket {
  readyState = 1; onmessage: PresenceSocket["onmessage"] = null; onclose: PresenceSocket["onclose"] = null; onerror: PresenceSocket["onerror"] = null;
  sent: { op: number; d: Record<string, unknown> }[] = []; closed = false;
  send(value: string) { this.sent.push(JSON.parse(value)); }
  close() { this.closed = true; this.readyState = 3; }
  emit(value: unknown) { this.onmessage?.({ data: JSON.stringify(value) }); }
}
describe("live member presence", () => {
  it("reads actual idle/custom status, requests only the selected member, and never sends a presence-setting command", async () => {
    const socket = new Socket(); const service = createMemberPresence(() => socket, 50);
    try {
      const request = service.get("account", { authorization: "synthetic-token" }, "123456789012345678", "10001");
      socket.emit({ op: 10, d: { heartbeat_interval: 45000 } }); socket.emit({ op: 0, s: 1, t: "READY", d: {} });
      socket.emit({ op: 0, s: 2, t: "PRESENCE_UPDATE", d: { guild_id: "10001", user: { id: "123456789012345678" }, status: "idle", activities: [{ type: 4, state: "The whole world is our stage.", emoji: { name: "🌍" } }] } });
      expect(await request).toMatchObject({ status: "idle", customStatus: { text: "The whole world is our stage.", emoji: "🌍" } });
      expect(socket.sent.map(p => p.op)).toEqual([2, 8]); expect(socket.sent[0].d.presence).toBeUndefined();
      expect(socket.sent[1].d.user_ids).toEqual(["123456789012345678"]);
      socket.onclose?.(); expect((await service.get("account", { authorization: "synthetic-token" }, "123456789012345678", "10001")).status).toBe("unknown");
    } finally { service.close(); }
  });
  it("does not infer status from message activity or missing presence data", async () => {
    expect(parsePresence({ user: { id: "12345" }, activities: [] })).toBeUndefined();
    expect(parsePresence({ user: { id: "12345" }, status: "invisible" })?.presence.status).toBe("offline");
    const socket = new Socket(); const service = createMemberPresence(() => socket, 1);
    try { expect((await service.get("account", { authorization: "synthetic-token" }, "12345", "10001")).status).toBe("unknown"); }
    finally { service.close(); }
  });
  it("closes old sockets on credential rotation and bounds active account connections", async () => {
    const sockets: Socket[] = []; const service = createMemberPresence(() => { const socket = new Socket(); sockets.push(socket); return socket; }, 1);
    try {
      await service.get("one", { authorization: "first-token" }, "12345", "10001");
      await service.get("one", { authorization: "rotated-token" }, "12345", "10001"); expect(sockets[0].closed).toBe(true);
      for (const id of ["two", "three", "four", "five"]) await service.get(id, { authorization: "synthetic-token" }, "12345", "10001");
      expect(sockets.filter(s => !s.closed)).toHaveLength(4); service.disconnect("five"); expect(sockets.at(-1)?.closed).toBe(true);
    } finally { service.close(); }
  });
});

function actionFixture(relation = 0) {
  const id = new Types.ObjectId(); const key = Buffer.alloc(32, 1).toString("base64");
  const account = { _id: id, providerUserId: "223456789012345678", encryptedCredential: encryptCredential('{"authorization":"synthetic-secret"}', key) };
  vi.spyOn(Account, "findOne").mockReturnValue({ select: () => ({ lean: async () => account }) } as unknown as ReturnType<typeof Account.findOne>);
  vi.spyOn(Account, "exists").mockResolvedValue({ _id: id });
  const transport = vi.fn<typeof fetch>().mockImplementation(async url => String(url).endsWith("/channels") ? new Response('{"id":"333456789012345678"}') : new Response(null, { status: 204 }));
  const action = createProfileActions(key, () => async () => relation ? [{ id: "123456789012345678", type: relation }] : [], transport);
  return { action, transport, id: String(id) };
}
describe("explicit profile account actions", () => {
  it("sends one friend request for concurrent clicks and never sends a chat message", async () => {
    const f = actionFixture();
    const results = await Promise.all([f.action(f.id, "123456789012345678", "friend"), f.action(f.id, "123456789012345678", "friend")]);
    expect(results).toEqual([{ relationship: "outgoing" }, { relationship: "outgoing" }]); expect(f.transport).toHaveBeenCalledTimes(1);
    expect(f.transport).toHaveBeenCalledWith("https://discord.com/api/v10/users/@me/relationships/123456789012345678", expect.objectContaining({ method: "PUT", body: "{}", redirect: "error" }));
  });
  it.each([1, 4])("does not resend an existing relationship %s", async relation => { const f = actionFixture(relation); await f.action(f.id, "123456789012345678", "friend"); expect(f.transport).not.toHaveBeenCalled(); });
  it("accepts an incoming friend request only on an explicit action", async () => { const f = actionFixture(3); expect(await f.action(f.id, "123456789012345678", "friend")).toEqual({ relationship: "friend" }); });
  it("opens only a DM channel and sends no content", async () => {
    const f = actionFixture(); expect(await f.action(f.id, "123456789012345678", "message")).toEqual({ url: "https://discord.com/channels/@me/333456789012345678" });
    expect(f.transport).toHaveBeenCalledWith("https://discord.com/api/v10/users/@me/channels", expect.objectContaining({ method: "POST", body: '{"recipients":["123456789012345678"]}' }));
  });
  it.each(["friend", "message"] as const)("refuses blocked-user %s actions", async action => { const f = actionFixture(2); await expect(f.action(f.id, "123456789012345678", action)).rejects.toMatchObject({ status: 409 }); expect(f.transport).not.toHaveBeenCalled(); });
  it("does not retry writes or expose verification challenges", async () => {
    const f = actionFixture(); f.transport.mockResolvedValue(new Response('{"captcha_key":["private challenge"],"captcha_sitekey":"private"}', { status: 400 }));
    await expect(f.action(f.id, "123456789012345678", "friend")).rejects.toMatchObject({ status: 409, message: "Discord requires verification. Complete this action in Discord." }); expect(f.transport).toHaveBeenCalledTimes(1);
  });
  it("does not send an action after the account is disconnected", async () => {
    const f = actionFixture(); vi.mocked(Account.exists).mockResolvedValue(null);
    await expect(f.action(f.id, "123456789012345678", "friend")).rejects.toMatchObject({ status: 409 }); expect(f.transport).not.toHaveBeenCalled();
  });
});
