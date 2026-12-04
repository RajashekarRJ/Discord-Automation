import { describe, expect, it, vi } from "vitest";
import { discordReader, DiscordReadError } from "../src/discord-reader.js";
import { discoverGuilds } from "../src/scan-engine.js";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { MemorySessionStore } from "../src/sessions.js";
import { cookieName } from "../src/cookies.js";
import { ScanError, type PublicScanJob, type ScanService } from "../src/scan-service.js";

describe("server metadata discovery", () => {
  it("paginates guild pages and rejects repeated pages", async () => {
    const page=Array.from({length:200},(_,index)=>({id:String(10000+index),name:'Test guild'}));
    const get=vi.fn(async (path:string)=>path.includes('after=')?[]:page);
    expect(await discoverGuilds(get,async()=>{})).toHaveLength(200);
    expect(get).toHaveBeenCalledWith('/users/@me/guilds?limit=200&with_counts=true&after=10199');
    await expect(discoverGuilds(async()=>page,async()=>{})).rejects.toThrow('repeated server page');
  });
  it("checks cancellation before network access and validates responses", async () => {
    const get=vi.fn();
    await expect(discoverGuilds(get,async()=>{throw new Error('paused');})).rejects.toThrow('paused');
    expect(get).not.toHaveBeenCalled();
    await expect(discoverGuilds(async()=>({bad:true}),async()=>{})).rejects.toThrow('unexpected scan response');
  });
});

describe("Discord scan reader", () => {
  it("retries temporary malformed JSON without exposing its body", async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response("temporary invalid response")).mockResolvedValueOnce(new Response("[]"));
    const wait = vi.fn(async () => {});
    expect(await discordReader({ authorization: "test-token" }, async () => {}, 0, transport, wait)("/channels/20001/messages?limit=50")).toEqual([]);
    expect(transport).toHaveBeenCalledTimes(2);
    expect(wait).toHaveBeenCalledWith(500);
  });
  it("bounds malformed-response retries and preserves a safe retryable error", async () => {
    const transport = vi.fn<typeof fetch>().mockImplementation(async () => new Response("private upstream data"));
    await expect(discordReader({ authorization: "test-token" }, async () => {}, 0, transport, async () => {})("/channels/20001/messages?limit=50"))
      .rejects.toMatchObject({ status: 502, message: "Discord returned an invalid scan response." });
    expect(transport).toHaveBeenCalledTimes(4);
  });
  it("recovers from temporary connection and upstream failures", async () => {
    const transport = vi.fn<typeof fetch>().mockRejectedValueOnce(new Error("connection reset")).mockResolvedValueOnce(new Response("unavailable", { status: 503 })).mockResolvedValueOnce(new Response("[]"));
    expect(await discordReader({ authorization: "test-token" }, async () => {}, 0, transport, async () => {})("/channels/20001/messages?limit=50")).toEqual([]);
    expect(transport).toHaveBeenCalledTimes(3);
  });
  it("retries rate limits using retry_after without following redirects", async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('{"retry_after":0.1}', { status: 429 })).mockResolvedValueOnce(new Response("[]"));
    const checkpoint = vi.fn(async () => {});
    const wait = vi.fn(async () => {});
    expect(await discordReader({ authorization: "test-token" }, checkpoint, 300, transport, wait)("/users/@me/guilds?limit=200")).toEqual([]);
    expect(wait).toHaveBeenCalledWith(100);
    expect(transport).toHaveBeenCalledTimes(2);
    expect(transport).toHaveBeenCalledWith("https://discord.com/api/v10/users/@me/guilds?limit=200", expect.objectContaining({ method: "GET", redirect: "error" }));
  });
  it.each([401, 403, 404, 500, 302])("handles HTTP %i without leaking the upstream body", async (status) => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response("sensitive body", { status }));
    await expect(discordReader({ authorization: "test-token" }, async () => {}, 0, transport, async () => {})("/guilds/10001/channels")).rejects.not.toThrow("sensitive body");
  });
  it("bounds retries and rejects long rate-limit waits", async () => {
    const transport = vi.fn<typeof fetch>().mockImplementation(async () => new Response('{"retry_after":0}', { status: 429 }));
    await expect(discordReader({ authorization: "test-token" }, async () => {}, 0, transport, async () => {})("/guilds/10001/channels")).rejects.toMatchObject({ status: 429 });
    expect(transport).toHaveBeenCalledTimes(4);
    transport.mockImplementation(async () => new Response('{"retry_after":120}', { status: 429 }));
    await expect(discordReader({ authorization: "test-token" }, async () => {}, 0, transport, async () => {})("/guilds/10001/channels")).rejects.toMatchObject({ status: 429 });
  });
  it("stops before network access when cancelled and refuses unlisted resources", async () => {
    const transport = vi.fn<typeof fetch>();
    const get = discordReader({ authorization: "test-token" }, async () => { throw new Error("cancelled"); }, 0, transport);
    await expect(get("/guilds/10001/channels")).rejects.toThrow("cancelled");
    await expect(get("https://attacker.test")).rejects.toThrow("Unsupported scan resource");
    expect(transport).not.toHaveBeenCalled();
  });
});

describe("protected scan API", () => {
  async function fixture() {
    const config = loadConfig({ NODE_ENV: "test", MONGODB_URI: "unused" });
    const sessions = new MemorySessionStore();
    const job: PublicScanJob = { id: "123", accountId: "account", account: "Test", server: "All", status: "queued", progress: 0, servers: 0, channels: 0, messages: 0, skipped: 0, lastActivity: new Date().toISOString() };
    const scans: ScanService = { enqueue: vi.fn(async () => job), list: async () => [job], control: vi.fn(async () => ({ ...job, status: "paused" })), cancelAccount: async () => {}, startWorker: () => {}, close: async () => {} };
    const app = await buildApp(config, { scans, sessions, users: { findByLoginId: async () => null, findById: async () => ({ id: "admin", loginId: "test", passwordHash: "unused" }) } });
    const cookies = { [cookieName(config)]: await sessions.create({ userId: "admin", remember: false }, 60) };
    return { app, scans, cookies };
  }
  it("requires authentication for scan jobs, data, start, and controls", async () => {
    const f = await fixture();
    try {
      for (const url of ["/api/live", "/api/scan-status", "/api/overview", "/api/database-storage", "/api/notifications", "/api/scan-jobs", "/api/servers", "/api/servers/123/channels", "/api/channels/123/messages", "/api/channels/123/users/12345/profile"]) expect((await f.app.inject(url)).statusCode).toBe(401);
      for (const url of ["/api/notifications/read", "/api/accounts/actions", "/api/accounts/123/scan", "/api/scan-jobs/123/pause", "/api/scan-jobs/clear-history", "/api/channels/123/users/12345/note"]) expect((await f.app.inject({ method: "POST", url })).statusCode).toBe(401);
      expect(f.scans.enqueue).not.toHaveBeenCalled();
    } finally { await f.app.close(); }
  });
  it("queues a job and handles controls, validation, and cross-origin requests", async () => {
    const f = await fixture();
    try {
      expect((await f.app.inject({ method: "POST", url: "/api/accounts/account/scan", cookies: f.cookies })).statusCode).toBe(202);
      expect((await f.app.inject({ url: "/api/scan-jobs", cookies: f.cookies })).json().demo).toBe(false);
      expect((await f.app.inject({ method: "POST", url: "/api/scan-jobs/123/pause", cookies: f.cookies })).json().data.status).toBe("paused");
      expect((await f.app.inject({ method: "POST", url: "/api/scan-jobs/123/invalid", cookies: f.cookies })).statusCode).toBe(400);
      expect((await f.app.inject({ method: "POST", url: "/api/accounts/account/scan", cookies: f.cookies, headers: { origin: "https://attacker.test" } })).statusCode).toBe(403);
      expect((await f.app.inject({ method: "POST", url: "/api/scan-jobs/clear-history", cookies: f.cookies, headers: { origin: "https://attacker.test" } })).statusCode).toBe(403);
      expect((await f.app.inject({ method: "POST", url: "/api/scan-jobs/clear-history", cookies: f.cookies, payload: { active: true } })).statusCode).toBe(400);
      vi.mocked(f.scans.enqueue).mockRejectedValueOnce(new ScanError("Reconnect account.", 409));
      expect((await f.app.inject({ method: "POST", url: "/api/accounts/account/scan", cookies: f.cookies })).statusCode).toBe(409);
    } finally { await f.app.close(); }
  });
});
