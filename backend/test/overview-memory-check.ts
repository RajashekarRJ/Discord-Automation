// Real MongoDB regression for overview queries exceeding shared-tier sort memory.
// Synthetic data only; cleanup is restricted to this disposable database.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import mongoose from "mongoose";
import { overviewRoutes } from "../src/routes/overview.js";
import { Account, Channel, IndexedMessage, Server } from "../src/models/domain.js";

const database = `orbitsentry_overview_${randomUUID().replaceAll("-", "").slice(0, 14)}`;
const app = Fastify();
const count = 12000;
const now = new Date();
const authorId = "123456789012345678";
const avatar = "0123456789abcdef0123456789abcdef";
const text = "Synthetic message ".padEnd(4000, "x");
try {
  await mongoose.connect(process.env.MONGODB_URI!, { dbName: database, serverSelectionTimeoutMS: 15000 });
  const accounts = await Account.create(["One", "Two"].map((alias) => ({ alias, identifier: alias, status: "online" as const })));
  const servers = await Server.create(accounts.map((account) => ({ accountId: account._id, providerGuildId: "10001", name: "Shared server" })));
  const channels = await Channel.create(servers.map((server) => ({ serverId: server._id, providerChannelId: "20001", name: "general", channelType: 0 })));
  // Two memberships holding the same history; only one has enriched author data.
  // Keep 96 MB of bodies above the original 32 MB blocking-sort limit.
  assert.ok(count * channels.length * Buffer.byteLength(text) > 32 * 1024 * 1024);
  for (const channel of channels) {
    for (let offset = 0; offset < count; offset += 1000) {
      await IndexedMessage.insertMany(Array.from({ length: Math.min(1000, count - offset) }, (_, index) => ({
        channelId: channel._id, providerMessageId: String(100000000000000000n + BigInt(offset + index)),
        author: "Synthetic Author", text, sentAt: new Date(now.getTime() - (count - offset - index) * 1000),
        ...(channel._id.equals(channels[1]._id) ? { authorId, authorAvatarHash: avatar } : {}),
      })));
    }
  }
  const restricted = await Channel.create({ serverId: servers[0]._id, providerChannelId: "20002", name: "restricted", channelType: 0, restricted: true });
  await IndexedMessage.create([
    { channelId: channels[0]._id, providerMessageId: "expired", author: "Old", text: "Outside retention", sentAt: new Date(now.getTime() - 25 * 3600000) },
    { channelId: restricted._id, providerMessageId: "restricted", author: "Restricted", text: "Not accessible", sentAt: now },
  ]);
  await app.register(overviewRoutes, { prefix: "/api" });
  const start = performance.now();
  const response = await app.inject("/api/overview");
  assert.equal(response.statusCode, 200, response.body);
  const { data } = response.json();
  assert.equal(data.metrics.connectedAccounts, 2);
  assert.equal(data.metrics.servers, 1);
  assert.equal(data.metrics.accessibleChannels, 1);
  assert.equal(data.metrics.indexedChannels, 1);
  assert.equal(data.metrics.messages, count);
  assert.equal(data.activity.reduce((sum: number, hour: { value: number }) => sum + hour.value, 0), count);
  assert.equal(data.recentMessages.length, 5);
  for (const [index, message] of data.recentMessages.entries()) {
    assert.equal(message.text, text);
    assert.ok(message.avatarUrl.includes(avatar), "Prefer the membership containing enriched author metadata.");
    assert.equal(message.time, new Date(now.getTime() - (index + 1) * 1000).toISOString());
  }
  console.log(`PASS: 24,000 records / 96 MB of message bodies; overview returns exact deduplicated 24-hour metrics, chart and five ordered messages with avatars (${Math.round(performance.now() - start)} ms).`);
} finally {
  await app.close();
  if (mongoose.connection.readyState === 1) {
    assert.equal(mongoose.connection.name, database);
    assert.match(database, /^orbitsentry_overview_[a-f0-9]{14}$/);
    await mongoose.connection.dropDatabase();
  }
  await mongoose.disconnect();
}
