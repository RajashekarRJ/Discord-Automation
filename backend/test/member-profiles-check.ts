// Real MongoDB: profile permissions, live public fields, role caching, and private notes for separate viewers.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { cookieName } from "../src/cookies.js";
import { Account, Channel, IndexedMessage, Server, UserProfileNote } from "../src/models/domain.js";
import { MemorySessionStore } from "../src/sessions.js";
import { encryptCredential } from "../src/credential-vault.js";
import { DiscordReadError } from "../src/discord-reader.js";

const database = `orbitsentry_profiles_${randomUUID().replaceAll("-", "").slice(0, 14)}`;
const config = loadConfig({ ...process.env, NODE_ENV: "test", ACCOUNT_ENCRYPTION_KEY: randomBytes(32).toString("base64") });
const userId = "123456789012345678", fallbackId = "123456789012345679", hash = "0123456789abcdef0123456789abcdef";
const paths: string[] = [];
const mutations: { method?: string; url: string; body?: unknown }[] = [];
let relationship = 0;
let app: Awaited<ReturnType<typeof buildApp>> | undefined;
try {
  await mongoose.connect(config.MONGODB_URI, { dbName: database, serverSelectionTimeoutMS: 15000 });
  await Promise.all([Account.init(), Channel.init(), Server.init(), IndexedMessage.init(), UserProfileNote.init()]);
  const account = await Account.create({ alias: "Fixture account", identifier: "@fixture", status: "online", autoScanEnabled: false,
    encryptedCredential: encryptCredential('{"authorization":"synthetic-private-session"}', config.ACCOUNT_ENCRYPTION_KEY!) });
  const server = await Server.create({ accountId: account._id, providerGuildId: "10001", name: "Fixture community" });
  const channel = await Channel.create({ serverId: server._id, providerChannelId: "20001", name: "general", channelType: 0, messageCursor: "900000000000000000" });
  await IndexedMessage.insertMany([userId, fallbackId].map((id, index) => ({ channelId: channel._id, providerMessageId: String(800000000000000000n + BigInt(index)), author: "Saved author", authorId: id, authorUsername: "saved_author", text: "Preserve this message", contentVersion: 1, sentAt: new Date() })));
  const before = JSON.stringify(await Channel.findById(channel._id).lean());
  const sessions = new MemorySessionStore();
  app = await buildApp(config, { sessions, enableScanWorker: false,
    users: { findByLoginId: async () => null, findById: async id => ["viewer-a", "viewer-b"].includes(id) ? { id, loginId: id, passwordHash: "unused" } : null },
    profilePresence: { get: async () => ({ status: "idle", customStatus: { text: "The whole world is our stage.", emoji: "🌍" } }), disconnect: () => {}, close: () => {} },
    profileActionTransport: async (url, options) => {
      mutations.push({ url: String(url), method: options?.method, body: JSON.parse(String(options?.body)) });
      if (String(url).includes("/relationships/")) { relationship = 4; return new Response(null, { status: 204 }); }
      assert.equal(String(url), "https://discord.com/api/v10/users/@me/channels");
      return new Response('{"id":"333456789012345678"}');
    },
    scanReader: (_session, checkpoint) => async path => {
      paths.push(path); await checkpoint();
      if (path === "/users/@me/relationships") return relationship ? [{ id: userId, type: relationship }] : [];
      if (path.includes(fallbackId)) throw new DiscordReadError(403, "Synthetic denied profile");
      if (path.startsWith(`/users/${userId}/profile?`)) return { user: { id: userId, username: "znullptr", global_name: "Znull*", banner: hash },
        user_profile: { bio: "Building useful communities.", accent_color: 0x142447 }, badges: [{ id: "badge", description: "Profile badge", icon: hash }],
        connected_accounts: [{ id: "github-id", type: "github", name: "ExampleDeveloper", verified: true }, { id: "12345", type: "roblox", name: "ExamplePlayer" }, { id: "hidden", type: "twitch", name: "PrivateConnection", visibility: 0 }] };
      if (path === `/users/${userId}`) return { id: userId, username: "znullptr", global_name: "Znull*", avatar: null, banner: hash, accent_color: 0x354052, bio: "Building useful communities.", email: "must-not-leak@example.test", phone: "must-not-leak" };
      if (path === `/guilds/10001/members/${userId}`) return { nick: "Server nickname", joined_at: "2022-07-15T12:00:00Z", roles: ["30001", "30002"] };
      if (path === "/guilds/10001/roles") return [{ id: "30001", name: "Member", color: 0, position: 1 }, { id: "30002", name: "Creator", color: 0xff00ff, position: 2, unicode_emoji: "😎" }];
      throw new Error(`Unexpected test read: ${path}`);
    },
  });
  const cookiesA = { [cookieName(config)]: await sessions.create({ userId: "viewer-a", remember: false }, 300) };
  const cookiesB = { [cookieName(config)]: await sessions.create({ userId: "viewer-b", remember: false }, 300) };
  const profile = `/api/channels/${channel._id}/users/${userId}/profile`, note = `/api/channels/${channel._id}/users/${userId}/note`;
  assert.equal((await app.inject(profile)).statusCode, 401);
  assert.equal((await app.inject({ method: "POST", url: note, payload: { note: "unauthorized" } })).statusCode, 401);
  const response = await app.inject({ url: profile, cookies: cookiesA }); assert.equal(response.statusCode, 200, response.body);
  const data = response.json().data;
  assert.equal(data.displayName, "Server nickname"); assert.equal(data.username, "znullptr"); assert.equal(data.joinedAt, "2022-07-15T12:00:00.000Z");
  assert.deepEqual(data.roles.map((role: { name: string }) => role.name), ["Creator", "Member"]); assert.equal(data.rolesAvailable, true);
  assert.equal(data.bannerUrl, `https://cdn.discordapp.com/banners/${userId}/${hash}.png?size=512`);
  assert.equal(data.note, ""); assert.equal(data.source, "discord"); assert.equal(data.email, undefined); assert.equal(data.phone, undefined);
  assert.equal(data.presence.status, "idle"); assert.equal(data.presence.customStatus.emoji, "🌍");
  assert.equal(data.connections.length, 2); assert.equal(data.connections[0].url, "https://github.com/ExampleDeveloper");
  assert.ok(!response.body.includes("PrivateConnection")); assert.equal(data.badges.length, 1); assert.equal(data.accentColor, 0x142447);
  assert.equal(data.actingAccountId, String(account._id)); assert.equal(data.accounts[0].name, "Fixture account");
  assert.ok(!response.body.includes("synthetic-private-session")); assert.equal(response.headers["cache-control"], "no-store");
  const reads = paths.length;
  await app.inject({ url: profile, cookies: cookiesB }); assert.equal(paths.length, reads, "Public profile and role metadata are cached.");
  assert.equal((await app.inject({ url: `${profile}?accountId=${new mongoose.Types.ObjectId()}`, cookies: cookiesA })).statusCode, 403);
  const actionUrl = `/api/channels/${channel._id}/users/${userId}/actions`;
  const payload = { accountId: String(account._id), action: "friend" };
  assert.equal((await app.inject({ method: "POST", url: actionUrl, payload })).statusCode, 401);
  assert.equal((await app.inject({ method: "POST", url: actionUrl, cookies: cookiesA, payload: { ...payload, content: "never send content" } })).statusCode, 400);
  assert.equal((await app.inject({ method: "POST", url: actionUrl, cookies: cookiesA, payload: { ...payload, accountId: String(new mongoose.Types.ObjectId()) } })).statusCode, 403);
  assert.equal((await app.inject({ method: "POST", url: actionUrl, cookies: cookiesA, headers: { origin: "https://attacker.test" }, payload })).statusCode, 403);
  assert.equal(mutations.length, 0);
  const sent = await app.inject({ method: "POST", url: actionUrl, cookies: cookiesA, payload });
  assert.equal(sent.statusCode, 200, sent.body); assert.equal(sent.json().data.relationship, "outgoing");
  assert.equal((await app.inject({ method: "POST", url: actionUrl, cookies: cookiesA, payload })).statusCode, 200);
  assert.equal(mutations.length, 1, "Repeated clicks do not send another pending friend request.");
  const dm = await app.inject({ method: "POST", url: actionUrl, cookies: cookiesA, payload: { ...payload, action: "message" } });
  assert.equal(dm.statusCode, 200, dm.body); assert.equal(dm.json().data.url, "https://discord.com/channels/@me/333456789012345678");
  assert.deepEqual(mutations[1].body, { recipients: [userId] }); assert.equal(mutations.length, 2);
  const saved = await app.inject({ method: "POST", url: note, cookies: cookiesA, payload: { note: "Only viewer A can read this note." } }); assert.equal(saved.statusCode, 200, saved.body);
  assert.equal((await app.inject({ url: profile, cookies: cookiesB })).json().data.note, "", "Notes must never leak through the shared public-profile cache.");
  assert.equal((await app.inject({ url: profile, cookies: cookiesA })).json().data.note, "Only viewer A can read this note.");
  await app.inject({ method: "POST", url: note, cookies: cookiesB, payload: { note: "Viewer B's own note." } });
  assert.equal(await UserProfileNote.countDocuments(), 2);
  assert.equal((await app.inject({ method: "POST", url: note, cookies: cookiesA, payload: { note: "x".repeat(2001) } })).statusCode, 400);
  assert.equal((await app.inject({ method: "POST", url: note, cookies: cookiesA, payload: { note: "spoof", viewerId: "viewer-b" } })).statusCode, 400);
  assert.equal((await app.inject({ method: "POST", url: note, cookies: cookiesA, headers: { origin: "https://attacker.test" }, payload: { note: "spoof" } })).statusCode, 403);
  const unavailable = await app.inject({ url: `/api/channels/${channel._id}/users/${fallbackId}/profile`, cookies: cookiesA });
  assert.equal(unavailable.statusCode, 200); assert.equal(unavailable.json().data.source, "indexed"); assert.equal(unavailable.json().data.joinedAt, undefined); assert.equal(unavailable.json().data.rolesAvailable, false);
  assert.equal((await app.inject({ url: `/api/channels/${channel._id}/users/999999999999999999/profile`, cookies: cookiesA })).statusCode, 404);
  assert.equal(JSON.stringify(await Channel.findById(channel._id).lean()), before); assert.equal(await IndexedMessage.countDocuments(), 2);
  await Channel.updateOne({ _id: channel._id }, { $set: { restricted: true } });
  assert.equal((await app.inject({ url: profile, cookies: cookiesA })).statusCode, 403);
  assert.equal((await app.inject({ method: "POST", url: note, cookies: cookiesA, payload: { note: "forbidden" } })).statusCode, 403);
  assert.equal(await UserProfileNote.countDocuments(), 2);
  assert.ok(paths.every(path => /^\/(users\/\d+(?:\/profile\?with_mutual_guilds=false&with_mutual_friends=false&guild_id=\d+)?|users\/@me\/relationships|guilds\/\d+\/(members\/\d+|roles))$/.test(path)), "Profile lookups must only read approved resources.");
  assert.ok(mutations.every(m => !m.url.includes("/messages")), "Opening a DM must never send a chat message.");
  console.log("PASS: real profile/banner/join date/roles, cached read-only lookups, private notes isolated per administrator, validation, auth, channel permissions, and indexed fallback; messages/cursors preserved.");
} finally {
  await app?.close();
  if (mongoose.connection.readyState === 1) { assert.equal(mongoose.connection.name, database); assert.match(database, /^orbitsentry_profiles_[a-f0-9]{14}$/); await mongoose.connection.dropDatabase(); }
  await mongoose.disconnect();
}
