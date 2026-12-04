// Authenticated API + real MongoDB permission regression, controlled Discord reads only.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { Account, Channel, IndexedMessage, Server } from "../src/models/domain.js";
import { encryptCredential } from "../src/credential-vault.js";
import { MemorySessionStore } from "../src/sessions.js";
import { cookieName } from "../src/cookies.js";
import { DiscordReadError } from "../src/discord-reader.js";
import { afterSnowflake } from "../src/scan-window.js";
import { LiveEvents } from "../src/live-events.js";

const database = `orbitsentry_access_${randomUUID().replaceAll("-", "").slice(0, 14)}`;
const config = loadConfig({ ...process.env, NODE_ENV: "test", ACCOUNT_ENCRYPTION_KEY: randomBytes(32).toString("base64") });
let app: Awaited<ReturnType<typeof buildApp>> | undefined;
try {
  await mongoose.connect(config.MONGODB_URI, { dbName: database, maxPoolSize: 3, autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 15000 });
  const accounts = await Account.insertMany(["One", "Two"].map(alias => ({ alias, identifier: alias, status: "online" as const, autoScanEnabled: false,
    encryptedCredential: encryptCredential(JSON.stringify({ authorization: alias }), config.ACCOUNT_ENCRYPTION_KEY!) })));
  const servers = await Server.insertMany(accounts.map(account => ({ accountId: account._id, providerGuildId: "10001", name: "Shared fixture" })));
  await Channel.insertMany(servers.flatMap((server, index) => [
    { serverId: server._id, providerChannelId: "20001", name: "hidden-private", channelType: 0, restricted: true },
    { serverId: server._id, providerChannelId: "20002", name: "shared-readable", channelType: 0, restricted: index === 0 },
  ]));
  const newlyDenied = await Channel.create({ serverId: servers[0]._id, providerChannelId: "20003", name: "revoked-access", channelType: 0 });
  await Channel.create({ serverId: servers[0]._id, providerChannelId: "20004", name: "public-but-empty", channelType: 0 });
  const stamp = new Date(Date.now() - 1000);
  const message = { id: (BigInt(afterSnowflake(stamp)) + 1n).toString(), timestamp: stamp.toISOString(), content: "Synthetic visible message", author: { id: "123456", username: "fixture" } };
  await IndexedMessage.create({ channelId: newlyDenied._id, providerMessageId: message.id, author: "fixture", text: "Previously cached private content", sentAt: stamp, authorId: "123456", contentVersion: 1 });
  const events = new LiveEvents(); let accessEvents = 0; events.subscribe(event => { if (event.type === "channels") accessEvents++; });
  const sessions = new MemorySessionStore();
  app = await buildApp(config, { sessions, events, enableScanWorker: false, enableChannelHistory: true,
    users: { findByLoginId: async () => null, findById: async () => ({ id: "admin", loginId: "fixture", passwordHash: "unused" }) },
    scanReader: session => async path => {
      if (path.includes("/channels/20003/")) throw new DiscordReadError(403, "Synthetic access revoked");
      if (path.includes("/channels/20002/")) { assert.equal(session.authorization, "Two"); return [message]; }
      return [];
    },
  });
  await app.ready();
  const cookies = { [cookieName(config)]: await sessions.create({ userId: "admin", remember: false }, 1200) };
  const get = (url: string) => app!.inject({ url, cookies });
  const listing = (await get(`/api/servers/${servers[0]._id}/channels`)).json().data;
  assert.equal(listing.some((channel: { name: string }) => channel.name === "hidden-private"), false);
  assert.equal(listing.filter((channel: { name: string }) => channel.name === "shared-readable").length, 1);
  assert.ok(listing.some((channel: { name: string }) => channel.name === "public-but-empty"), "Empty does not mean inaccessible.");
  const shared = listing.find((channel: { name: string }) => channel.name === "shared-readable");
  assert.equal((await get(`/api/channels/${shared.id}/messages`)).json().data.length, 1);
  const denied = await get(`/api/channels/${newlyDenied._id}/messages`);
  assert.equal(denied.statusCode, 403); assert.ok(!denied.body.includes("Previously cached private content"));
  assert.equal((await Channel.findById(newlyDenied._id).lean())?.restricted, true);
  const refreshed = (await get(`/api/servers/${servers[0]._id}/channels`)).json().data;
  assert.ok(refreshed.every((channel: { restricted: boolean; name: string }) => !channel.restricted && channel.name !== "revoked-access" && channel.name !== "hidden-private"));
  const structure = (await get(`/api/servers/${servers[0]._id}/structure`)).json().data;
  assert.ok(structure.every((channel: { name: string }) => !["hidden-private", "revoked-access"].includes(channel.name)));
  assert.equal(accessEvents, 1, "Confirmed permission changes refresh the live channel list.");
  console.log("PASS: unreadable channels are hidden, shared readable channels appear once, empty channels remain, revoked access hides cached content immediately, and the live catalog updates.");
} finally {
  await app?.close();
  if (mongoose.connection.readyState === 1) { assert.equal(mongoose.connection.name, database); assert.match(database, /^orbitsentry_access_[a-f0-9]{14}$/); await mongoose.connection.dropDatabase(); }
  await mongoose.disconnect();
}
