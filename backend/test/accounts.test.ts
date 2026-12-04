import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ImportError, parseSession, verifyDiscordSession } from "../src/account-import.js";
import { decryptCredential, encryptCredential } from "../src/credential-vault.js";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { MemorySessionStore } from "../src/sessions.js";
import { cookieName } from "../src/cookies.js";
import type { AccountStore, PublicAccount } from "../src/account-store.js";
import { discordAvatarUrl, discordServerIconUrl } from "../src/discord-avatar.js";

const key = randomBytes(32).toString("base64");
const token = "test-session-token";
const identity = { id: "123456789012345678", username: "test_account", global_name: "Test Account" };
afterEach(() => vi.unstubAllGlobals());

describe("session parsing", () => {
  it.each([
    token, JSON.stringify(token), JSON.stringify({ token }),
    JSON.stringify({ authorization: token }), JSON.stringify({ localStorage: { token: JSON.stringify(token) } }),
    JSON.stringify({ localStorage: [{ name: "token", value: token }] }),
    JSON.stringify({ cookies: [], origins: [{ origin: "https://discord.com", localStorage: [{ name: "token", value: token }] }] }),
    JSON.stringify([{ name: "token", value: token, domain: ".discord.com" }]),
    JSON.stringify({ cookies: [{ name: "token", value: token }] }),
    `token=${token}; __dcfduid=test`, `Cookie: token=${token}; __dcfduid=test`,
    `Authorization: ${token}\nCookie: __dcfduid=test`,
    `# Netscape HTTP Cookie File\n.discord.com\tTRUE\t/\tTRUE\t0\ttoken\t${token}`,
  ])("extracts authorization from an accepted export", (input) => {
    expect(parseSession(input).authorization).toBe(token);
  });
  it("supports OAuth and bot credentials without changing their schemes", () => {
    expect(parseSession(JSON.stringify({ access_token: token })).authorization).toBe(`Bearer ${token}`);
    expect(parseSession(`Bot ${token}`).authorization).toBe(`Bot ${token}`);
  });
  it("ignores foreign-domain cookies and never treats tracking cookies as account identity", () => {
    expect(() => parseSession(JSON.stringify([{ name: "token", value: token, domain: "discord.com.attacker.test" }]))).toThrow("no Discord authorization");
    expect(() => parseSession("__dcfduid=tracking; __sdcfduid=tracking")).toThrow("no Discord authorization");
  });
  it.each(["", "{bad", "[]", "{}", "x".repeat(16001), "Cookie: token=x\r\nOther: injected", '{"token":"secret\\r\\nCookie: injected"}', '{"token":"a","authorization":"b"}'])
    ("rejects empty, malformed, oversized, and conflicting input", (input) => expect(() => parseSession(input)).toThrow(ImportError));
  it("does not execute pasted code", () => {
    expect(() => parseSession("javascript:alert(1)")).toThrow(ImportError);
  });
  it("ignores storage-state authorization belonging to another website", () => {
    expect(() => parseSession(JSON.stringify({ origins: [{ origin: "https://attacker.test", localStorage: [{ name: "token", value: token }] }] }))).toThrow("no Discord authorization");
  });
});

describe("credential encryption", () => {
  it("uses randomized authenticated encryption and rejects tampering and wrong keys", () => {
    const a = encryptCredential(token, key);
    const b = encryptCredential(token, key);
    expect(a).not.toBe(b);
    expect(a).not.toContain(token);
    expect(decryptCredential(a, key)).toBe(token);
    expect(() => decryptCredential(a, randomBytes(32).toString("base64"))).toThrow();
    const fields = a.split(":");
    fields[3] = Buffer.from("tampered").toString("base64");
    expect(() => decryptCredential(fields.join(":"), key)).toThrow();
  });
});

describe("Discord verification", () => {
  it.each(["8342729096ea3675442027381ff50dfe", "a_8342729096ea3675442027381ff50dfe", null])("retains the verified avatar hash %s", async (avatar) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ ...identity, avatar }))));
    expect(await verifyDiscordSession({ authorization: token })).toEqual({ ...identity, avatar });
  });
  it("rejects malformed avatar paths from the upstream identity response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ ...identity, avatar: "../../other.png" }))));
    await expect(verifyDiscordSession({ authorization: token })).rejects.toMatchObject({ statusCode: 502 });
  });
  it("verifies identity against the fixed Discord endpoint without following redirects", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(identity)));
    vi.stubGlobal("fetch", fetchMock);
    expect(await verifyDiscordSession({ authorization: token })).toEqual(identity);
    expect(fetchMock).toHaveBeenCalledWith("https://discord.com/api/v10/users/@me", expect.objectContaining({ redirect: "error", headers: { Authorization: token } }));
  });
  it.each([[401, 422], [403, 422], [429, 429], [500, 502], [302, 502]])("maps upstream status %i without exposing its body", async (upstream, expected) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("sensitive-upstream-body", { status: upstream })));
    await expect(verifyDiscordSession({ authorization: token })).rejects.toMatchObject({ statusCode: expected });
    await expect(verifyDiscordSession({ authorization: token })).rejects.not.toThrow("sensitive-upstream-body");
  });
  it("handles unavailable servers and malformed identity responses", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("secret")));
    await expect(verifyDiscordSession({ authorization: token })).rejects.toMatchObject({ statusCode: 502 });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response('{"username":"missing ID"}')));
    await expect(verifyDiscordSession({ authorization: token })).rejects.toMatchObject({ statusCode: 502 });
  });
});

describe("Discord avatar URLs", () => {
  it("uses each guild's icon and supports animation, while rejecting malformed paths", () => {
    expect(discordServerIconUrl("123456789012345678", "8342729096ea3675442027381ff50dfe")).toBe("https://cdn.discordapp.com/icons/123456789012345678/8342729096ea3675442027381ff50dfe.png?size=128");
    expect(discordServerIconUrl("123456789012345678", "a_8342729096ea3675442027381ff50dfe")).toBe("https://cdn.discordapp.com/icons/123456789012345678/a_8342729096ea3675442027381ff50dfe.gif?size=128");
    expect(discordServerIconUrl("123456789012345678", null)).toBeUndefined();
    expect(discordServerIconUrl("../other", "8342729096ea3675442027381ff50dfe")).toBeUndefined();
    expect(discordServerIconUrl("123456789012345678", "../other.png")).toBeUndefined();
  });
  it("uses the account's public ID and custom hash, with animation support", () => {
    expect(discordAvatarUrl({ ...identity, avatar: "8342729096ea3675442027381ff50dfe" })).toBe("https://cdn.discordapp.com/avatars/123456789012345678/8342729096ea3675442027381ff50dfe.png?size=128");
    expect(discordAvatarUrl({ ...identity, avatar: "a_8342729096ea3675442027381ff50dfe" })).toBe("https://cdn.discordapp.com/avatars/123456789012345678/a_8342729096ea3675442027381ff50dfe.gif?size=128");
  });
  it("uses Discord's default avatar for migrated and legacy accounts", () => {
    expect(discordAvatarUrl({ id: "123456789012345678", avatar: null, discriminator: "0" })).toBe("https://cdn.discordapp.com/embed/avatars/0.png");
    expect(discordAvatarUrl({ id: "123456789012345678", discriminator: "1337" })).toBe("https://cdn.discordapp.com/embed/avatars/2.png");
    expect(discordAvatarUrl({ id: "123456789012345678", discriminator: "0000" })).toBe("https://cdn.discordapp.com/embed/avatars/0.png");
    expect(discordAvatarUrl({ id: "123456789016539982" })).toBe("https://cdn.discordapp.com/embed/avatars/1.png");
  });
});

async function fixture(encryptionKey: string | undefined = key) {
  const config = loadConfig({ NODE_ENV: "test", MONGODB_URI: "unused", ACCOUNT_ENCRYPTION_KEY: encryptionKey });
  const sessions = new MemorySessionStore();
  const stored: { account: PublicAccount | null; credential?: string } = { account: null };
  const save = vi.fn<AccountStore["save"]>(async (profile, credential) => {
    stored.credential = credential;
    stored.account = { id: profile.id, alias: profile.global_name || profile.username, identifier: `@${profile.username}`, status: "online", servers: 0, channels: 0, lastSync: new Date().toISOString(), security: "secure", group: "Primary", color: "#8647F5" };
    return stored.account;
  });
  const store: AccountStore = {
    list: async () => stored.account ? [stored.account] : [], save,
    disconnect: async (id, stopScans) => {
      if (!stored.account || stored.account.id !== id) return null;
      await stopScans?.(id);
      delete stored.credential;
      stored.account = null;
      return { id, removed: true };
    },
    clearAll: async (stopScans) => ({ removed: stored.account && await store.disconnect(stored.account.id, stopScans) ? 1 : 0 }),
  };
  const verify = vi.fn().mockResolvedValue(identity);
  const app = await buildApp(config, {
    sessions, accounts: store, verifySession: verify,
    users: { findByLoginId: async () => null, findById: async () => ({ id: "admin", loginId: "owner", passwordHash: "unused" }) },
  });
  const cookies = { [cookieName(config)]: await sessions.create({ userId: "admin", remember: false }, 60) };
  return { app, cookies, stored, save, verify };
}

describe("protected account API", () => {
  it("authenticates, verifies, encrypts, saves, lists, reconnects without duplicates, and disconnects", async () => {
    const f = await fixture();
    try {
      for (let i = 0; i < 2; i++) {
        const response = await f.app.inject({ method: "POST", url: "/api/accounts/import", cookies: f.cookies, payload: { cookieData: JSON.stringify({ token }) } });
        expect(response.statusCode).toBe(201);
        expect(response.json()).toMatchObject({ demo: false, data: { alias: identity.global_name, status: "online" } });
        expect(response.body).not.toContain(token);
        expect(response.body).not.toContain("encryptedCredential");
      }
      expect(JSON.parse(decryptCredential(f.stored.credential!, key))).toEqual({ authorization: token });
      const list = await f.app.inject({ url: "/api/accounts", cookies: f.cookies });
      expect(list.json().data).toHaveLength(1);
      const disconnected = await f.app.inject({ method: "POST", url: `/api/accounts/${identity.id}/disconnect`, cookies: f.cookies });
      expect(disconnected.json().data).toEqual({ id: identity.id, removed: true });
      expect(f.stored.credential).toBeUndefined();
      expect((await f.app.inject({ url: "/api/accounts", cookies: f.cookies })).json().data).toEqual([]);
      expect((await f.app.inject({ method: "POST", url: "/api/accounts/unknown/disconnect", cookies: f.cookies })).statusCode).toBe(404);
    } finally { await f.app.close(); }
  });
  it("clears all saved accounts and requires authentication for clearing", async () => {
    const f = await fixture();
    try {
      expect((await f.app.inject({ method: "POST", url: "/api/accounts/clear" })).statusCode).toBe(401);
      await f.app.inject({ method: "POST", url: "/api/accounts/import", cookies: f.cookies, payload: { cookieData: token } });
      expect((await f.app.inject({ method: "POST", url: "/api/accounts/clear", cookies: f.cookies, headers: { origin: "https://attacker.test" } })).statusCode).toBe(403);
      expect((await f.app.inject({ method: "POST", url: "/api/accounts/clear", cookies: f.cookies })).json().data).toEqual({ removed: 1 });
      expect(f.stored.account).toBeNull();
      expect(f.stored.credential).toBeUndefined();
      expect((await f.app.inject({ method: "POST", url: "/api/accounts/clear", cookies: f.cookies })).json().data).toEqual({ removed: 0 });
    } finally { await f.app.close(); }
  });
  it("requires authentication and rejects cross-origin imports", async () => {
    const f = await fixture();
    try {
      expect((await f.app.inject({ method: "POST", url: "/api/accounts/import", payload: { cookieData: token } })).statusCode).toBe(401);
      expect((await f.app.inject({ method: "POST", url: "/api/accounts/123/disconnect" })).statusCode).toBe(401);
      expect((await f.app.inject({ method: "POST", url: "/api/accounts/import", cookies: f.cookies, headers: { origin: "https://attacker.test" }, payload: { cookieData: token } })).statusCode).toBe(403);
      expect(f.verify).not.toHaveBeenCalled();
    } finally { await f.app.close(); }
  });
  it("rejects bad input before verification or saving", async () => {
    const f = await fixture();
    try {
      for (const payload of [{}, { cookieData: " " }, { cookieData: { $ne: "" } }, { cookieData: "x".repeat(16001) }, { cookieData: "__dcfduid=tracking" }]) {
        expect((await f.app.inject({ method: "POST", url: "/api/accounts/import", cookies: f.cookies, payload })).statusCode).toBe(400);
      }
      expect(f.verify).not.toHaveBeenCalled();
      expect(f.save).not.toHaveBeenCalled();
    } finally { await f.app.close(); }
  });
  it("does not persist rejected credentials or leak storage errors", async () => {
    const f = await fixture();
    try {
      f.verify.mockRejectedValueOnce(new ImportError("Invalid session.", 422));
      expect((await f.app.inject({ method: "POST", url: "/api/accounts/import", cookies: f.cookies, payload: { cookieData: token } })).statusCode).toBe(422);
      expect(f.save).not.toHaveBeenCalled();
      f.save.mockRejectedValueOnce(new Error(`secret ${token}`));
      const failed = await f.app.inject({ method: "POST", url: "/api/accounts/import", cookies: f.cookies, payload: { cookieData: token } });
      expect(failed.statusCode).toBe(500);
      expect(failed.body).not.toContain(token);
    } finally { await f.app.close(); }
  });
  it("requires an encryption key before accepting credentials", async () => {
    const f = await fixture("");
    try {
      expect((await f.app.inject({ method: "POST", url: "/api/accounts/import", cookies: f.cookies, payload: { cookieData: token } })).statusCode).toBe(503);
      expect(f.verify).not.toHaveBeenCalled();
    } finally { await f.app.close(); }
  });
  it("rate limits repeated imports", async () => {
    const f = await fixture();
    try {
      const statuses = [];
      for (let attempt = 0; attempt < 11; attempt++) {
        statuses.push((await f.app.inject({ method: "POST", url: "/api/accounts/import", cookies: f.cookies, payload: { cookieData: token } })).statusCode);
      }
      expect(statuses).toEqual([...Array(10).fill(201), 429]);
      expect(f.verify).toHaveBeenCalledTimes(10);
    } finally { await f.app.close(); }
  });
});
