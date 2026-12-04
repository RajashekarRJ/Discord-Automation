// Real API/MongoDB regression, synthetic identities and read responses, disposable data only.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { cookieName } from "../src/cookies.js";
import { Account, Channel, IndexedMessage, ScanJob, Server } from "../src/models/domain.js";
import { MemorySessionStore } from "../src/sessions.js";
import { encryptCredential } from "../src/credential-vault.js";
import { afterSnowflake } from "../src/scan-window.js";
import { messageAuthorFields } from "../src/message-authors.js";

const database = `orbitsentry_catalog_${randomUUID().replaceAll("-", "").slice(0, 14)}`;
const config = loadConfig({ ...process.env, NODE_ENV: "test", ACCOUNT_ENCRYPTION_KEY: randomBytes(32).toString("base64") });
const author = { id: "123456789012345678", username: "test_author", avatar: "a_0123456789abcdef0123456789abcdef", discriminator: "0" };
const now = new Date();
const timestamp = new Date(now.getTime() - 60000);
const messageId = (BigInt(afterSnowflake(timestamp)) + 1n).toString();
const requests: string[] = [];
let app: Awaited<ReturnType<typeof buildApp>> | undefined;
try {
  await mongoose.connect(config.MONGODB_URI, { dbName: database, serverSelectionTimeoutMS: 15000 });
  await Promise.all([Account.init(), Server.init(), Channel.init(), ScanJob.init(), IndexedMessage.init()]);
  const sessions = new MemorySessionStore();
  app = await buildApp(config, { sessions, users: { findByLoginId: async () => null, findById: async () => ({ id: "admin", loginId: "test", passwordHash: "unused" }) },
    scanReader: () => async (path) => { if (path.includes("/users/")) return [{ id: "10001", name: "Shared server", icon: null }]; requests.push(path); assert.ok(path.startsWith("/channels/20001/messages?")); return [{ id: messageId, timestamp: timestamp.toISOString(), content: "Original content", author }]; },
  });
  const cookies = { [cookieName(config)]: await sessions.create({ userId: "admin", remember: false }, 300) };
  const get = (url: string) => app!.inject({ url, cookies });
  assert.equal((await app.inject("/api/overview")).statusCode, 401);
  const empty = await get("/api/overview"); assert.equal(empty.statusCode, 200);
  assert.deepEqual(empty.json().data.metrics, { connectedAccounts: 0, servers: 0, accessibleChannels: 0, indexedChannels: 0, messages: 0, activeJobs: 0 });
  assert.ok(empty.json().data.activity.every((hour: { value: number }) => hour.value === 0));
  const accounts = await Account.insertMany(["First", "Second"].map((alias) => ({ alias, identifier: alias, status: "online" as const, encryptedCredential: encryptCredential('{"authorization":"synthetic-session"}', config.ACCOUNT_ENCRYPTION_KEY!) })));
  const servers = await Server.create(accounts.map((account) => ({ accountId: account._id, providerGuildId: "10001", name: "Shared server", channelsMappedJobId: "test" })));
  const channels = await Channel.create(servers.map((server, index) => ({ serverId: server._id, providerChannelId: "20001", name: "general", channelType: 0, restricted: index === 0, messageCursor: messageId })));
  await Channel.create({ serverId: servers[0]._id, providerChannelId: "30001", name: "Category", channelType: 4 });
  await IndexedMessage.create(channels.map((channel) => ({ channelId: channel._id, providerMessageId: messageId, author: "Test Author", text: "Original content", sentAt: timestamp })));
  const expiredId = (BigInt(messageId) - 1n).toString();
  await IndexedMessage.create({ channelId: channels[1]._id, providerMessageId: expiredId, author: "Expired", text: "Must never appear", sentAt: new Date(now.getTime() - 25 * 3600000) });
  const listed = (await get("/api/servers")).json().data;
  assert.equal(listed.length, 1); assert.equal(listed[0].accountIds.length, 2); assert.equal(listed[0].channels, 2);
  assert.equal(listed[0].providerGuildId, "10001", "The shared catalog must retain the Discord server identity for its deep link.");
  const listing = (await get(`/api/servers/${listed[0].id}/channels`)).json().data;
  assert.equal(listing.length, 1); assert.equal(listing[0].restricted, false);
  assert.equal((await get(`/api/servers/${servers[1]._id}/structure`)).json().data.length, 2);
  const merged = await get(`/api/channels/${channels[0]._id}/messages`);
  assert.equal(merged.statusCode, 200); assert.equal(merged.json().data.length, 1);
  assert.equal(merged.json().data[0].text, "Original content");
  assert.equal(merged.json().data[0].avatarUrl, `https://cdn.discordapp.com/avatars/${author.id}/${author.avatar}.gif?size=128`);
  assert.equal(requests.length, 1);
  assert.equal((await Channel.findById(channels[1]._id).lean())?.messageCursor, messageId);
  assert.equal((await IndexedMessage.findOne({ channelId: channels[1]._id, providerMessageId: messageId }).lean())?.authorId, author.id);
  await get(`/api/channels/${channels[0]._id}/messages`); assert.equal(requests.length, 1, "Saved avatar metadata must not trigger repeated refreshes.");
  const summary = (await get("/api/overview")).json();
  assert.equal(summary.demo, false); assert.equal(summary.data.metrics.servers, 1); assert.equal(summary.data.metrics.accessibleChannels, 1);
  assert.equal(summary.data.metrics.indexedChannels, 1); assert.equal(summary.data.metrics.messages, 1);
  assert.equal(summary.data.activity.reduce((sum: number, hour: { value: number }) => sum + hour.value, 0), 1);
  assert.equal(summary.data.recentMessages.length, 1); assert.ok(summary.data.recentMessages[0].avatarUrl.includes(author.avatar));
  await Channel.updateMany({ providerChannelId: "20001" }, { $set: { restricted: false } });
  assert.equal((await get("/api/overview")).json().data.metrics.messages, 1, "Messages stored under two memberships must count once.");
  assert.equal((await get(`/api/channels/${channels[0]._id}/messages`)).json().data.length, 1);
  console.log("PASS: real overview totals/chart, shared server and channel deduplication, message deduplication, and legacy avatar refresh without cursor changes.");
  await Channel.updateMany({ providerChannelId: "20001" }, { $set: { restricted: true } });
  assert.equal((await get(`/api/channels/${channels[0]._id}/messages`)).statusCode, 403);
  assert.equal((await get("/api/overview")).json().data.metrics.messages, 0);
  assert.equal((await app.inject({ method: "POST", url: `/api/accounts/${accounts[0]._id}/disconnect`, cookies })).statusCode, 200);
  assert.equal((await get("/api/servers")).json().data.length, 1);
  assert.equal(await Server.countDocuments({ accountId: accounts[1]._id }), 1);
  assert.deepEqual(messageAuthorFields(author).authorId, author.id);
  console.log("PASS: permission differences are respected; removing one membership retains the other account's server and history.");
} finally {
  await app?.close();
  if (mongoose.connection.readyState === 1) {
    assert.equal(mongoose.connection.name, database); assert.match(database, /^orbitsentry_catalog_[a-f0-9]{14}$/);
    await mongoose.connection.dropDatabase();
  }
  await mongoose.disconnect();
}
