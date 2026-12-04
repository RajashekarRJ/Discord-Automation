// Opt-in integration check: uses a new, disposable database, never the application database.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { cookieName } from "../src/cookies.js";
import { Account, Channel, Draft, IndexedMessage, ScanJob, Server } from "../src/models/domain.js";
import { User } from "../src/models/user.js";
import { MemorySessionStore } from "../src/sessions.js";
import { decryptCredential } from "../src/credential-vault.js";
import type { DiscordIdentity } from "../src/account-import.js";
import { discordAvatarUrl } from "../src/discord-avatar.js";
import { setTimeout as sleep } from "node:timers/promises";

const database = `communeai_test_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
const key = randomBytes(32).toString("base64");
const config = loadConfig({ ...process.env, NODE_ENV: "test", ACCOUNT_ENCRYPTION_KEY: key });
const identity: DiscordIdentity = { id: "123456789012345678", username: "persistence_test", global_name: "Persistence Test", avatar: "8342729096ea3675442027381ff50dfe" };
let verifications = 0;
let profileUnavailable = false;
let profileGate: Promise<void> | undefined;
let releaseProfile = () => {};
async function eventually(read: () => Promise<boolean>) {
  const deadline = Date.now() + 10000;
  while (!await read()) { assert.ok(Date.now() < deadline, "Background profile refresh timed out."); await sleep(50); }
}
const payload = { cookieData: JSON.stringify({ token: "test-only-session-token" }) };
let app: Awaited<ReturnType<typeof buildApp>> | undefined;

async function start() {
  const sessions = new MemorySessionStore();
  app = await buildApp(config, {
    sessions, verifySession: async () => { verifications++; await profileGate; if (profileUnavailable) throw new Error("Synthetic Discord failure"); return identity; },
    users: { findByLoginId: async () => null, findById: async () => ({ id: "test-admin", loginId: "test", passwordHash: "unused" }) },
  });
  const cookies = { [cookieName(config)]: await sessions.create({ userId: "test-admin", remember: false }, 60) };
  return cookies;
}

try {
  await mongoose.connect(config.MONGODB_URI, { dbName: database, serverSelectionTimeoutMS: 15000 });
  await Account.init();
  let cookies = await start();
  const imported = await app!.inject({ method: "POST", url: "/api/accounts/import", cookies, payload });
  assert.equal(imported.statusCode, 201);
  const id = imported.json().data.id;
  assert.equal(imported.json().data.avatarUrl, discordAvatarUrl(identity));
  const document = await Account.findById(id).select("+encryptedCredential").lean();
  assert.ok(document?.encryptedCredential);
  assert.equal(document.avatarHash, identity.avatar);
  assert.equal(JSON.parse(decryptCredential(document.encryptedCredential, key)).authorization, "test-only-session-token");
  assert.ok(!JSON.stringify(document).includes("test-only-session-token"));
  assert.equal((await Account.findById(id).lean())?.encryptedCredential, undefined);
  await app!.close();
  cookies = await start();
  const list = (await app!.inject({ url: "/api/accounts", cookies })).json();
  assert.equal(list.data.length, 1);
  assert.equal(list.data[0].id, id);
  assert.equal(list.data[0].avatarUrl, discordAvatarUrl(identity));
  assert.equal(verifications, 1); // Fresh saved avatars need no extra Discord request.
  identity.avatar = "a_8342729096ea3675442027381ff50dfe";
  await Account.updateOne({ _id: id }, { $unset: { avatarHash: 1, avatarCheckedAt: 1 }, $set: { servers: 3, channels: 5 } });
  profileGate = new Promise<void>((resolve) => { releaseProfile = resolve; });
  const refreshed = await Promise.race([Promise.all(Array.from({ length: 3 }, () => app!.inject({ url: "/api/accounts", cookies }))), sleep(10000).then(() => { throw new Error("Account listing waited for the blocked profile request."); })]);
  assert.ok(refreshed.every((response) => response.statusCode === 200));
  releaseProfile(); profileGate = undefined;
  await eventually(async () => (await Account.findById(id).lean())?.avatarHash === identity.avatar);
  assert.equal(verifications, 2); // Concurrent reads share a profile refresh.
  const upgraded = await Account.findById(id).select("+encryptedCredential").lean();
  assert.equal(upgraded?.avatarHash, identity.avatar);
  assert.equal(upgraded?.servers, 3); assert.equal(upgraded?.channels, 5);
  assert.equal(upgraded?.encryptedCredential, document.encryptedCredential);
  assert.equal(upgraded?.lastSyncAt?.getTime(), document.lastSyncAt?.getTime());
  profileUnavailable = true;
  await Account.updateOne({ _id: id }, { $set: { avatarCheckedAt: new Date(0) } });
  const unavailable = await app!.inject({ url: "/api/accounts", cookies });
  assert.equal(unavailable.statusCode, 200);
  assert.equal(unavailable.json().data[0].avatarUrl, discordAvatarUrl(identity));
  assert.equal(unavailable.json().data[0].status, "online");
  await app!.inject({ url: "/api/accounts", cookies });
  await eventually(async () => verifications === 3);
  assert.equal(verifications, 3); // Failure retries are throttled, including on subsequent list reads.
  profileUnavailable = false;
  identity.avatar = null;
  const simultaneous = await Promise.all(Array.from({ length: 3 }, () => app!.inject({ method: "POST", url: "/api/accounts/import", cookies, payload })));
  assert.ok(simultaneous.every((response) => response.statusCode === 201));
  assert.equal(await Account.countDocuments(), 1);
  const defaultAvatar = await Account.findById(id).lean();
  assert.equal(defaultAvatar?.avatarHash, null); // Reimport clears a custom avatar removed in Discord.
  assert.equal((await app!.inject({ url: "/api/accounts", cookies })).json().data[0].avatarUrl, discordAvatarUrl(identity));
  const other = await Account.create({ alias: "Other account", identifier: "@other", providerUserId: "123456789012345679" });
  const server = await Server.create({ accountId: id, name: "Removal test" });
  const channel = await Channel.create({ serverId: server._id, name: "test" });
  await IndexedMessage.create({ channelId: channel._id, providerMessageId: "123456789", author: "test", text: "test", sentAt: new Date() });
  await ScanJob.create({ accountId: id, status: "paused", active: true });
  await User.create({ loginId: "retained-admin", passwordHash: "test-only-hash" });
  await Draft.create({ title: "Retained draft" });
  const disconnected = await app!.inject({ method: "POST", url: `/api/accounts/${id}/disconnect`, cookies });
  assert.deepEqual(disconnected.json().data, { id, removed: true });
  assert.equal(await Account.findById(id).lean(), null);
  assert.ok(await Account.findById(other._id).lean());
  assert.equal(await Server.countDocuments(), 0); assert.equal(await Channel.countDocuments(), 0);
  assert.equal(await IndexedMessage.countDocuments(), 0); assert.equal(await ScanJob.countDocuments(), 0);
  const cleared = await app!.inject({ method: "POST", url: "/api/accounts/clear", cookies });
  assert.equal(cleared.json().data.removed, 1);
  assert.equal(await Account.countDocuments(), 0);
  assert.equal(await User.countDocuments(), 1); assert.equal(await Draft.countDocuments(), 1);
  await app!.close(); cookies = await start();
  assert.deepEqual((await app!.inject({ url: "/api/accounts", cookies })).json().data, []);
  console.log("PASS: custom/animated/default avatar persistence, upgrade refresh, concurrent refresh deduplication, safe throttled failures, reimport, encrypted storage, removal, and administrator/draft preservation.");
} finally {
  releaseProfile();
  await app?.close();
  if (mongoose.connection.readyState === 1) {
    assert.equal(mongoose.connection.name, database);
    assert.match(database, /^communeai_test_[a-f0-9]{16}$/);
    await mongoose.connection.dropDatabase();
  }
  await mongoose.disconnect();
}
