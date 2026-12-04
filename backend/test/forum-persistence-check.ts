// Real authenticated API + disposable MongoDB, with entirely controlled Discord reads.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { Account, Channel, IndexedMessage, ScanJob, Server } from "../src/models/domain.js";
import { encryptCredential } from "../src/credential-vault.js";
import { MemorySessionStore } from "../src/sessions.js";
import { cookieName } from "../src/cookies.js";
import { DiscordReadError } from "../src/discord-reader.js";
import { afterSnowflake } from "../src/scan-window.js";
import { runScanWorkflow } from "../src/scan-workflow.js";

const database = `orbitsentry_forum_${randomUUID().replaceAll("-", "").slice(0, 14)}`;
const config = loadConfig({ ...process.env, NODE_ENV: "test", ACCOUNT_ENCRYPTION_KEY: randomBytes(32).toString("base64") });
const now = Date.now(), stamp = new Date(now - 1000);
const message = { id: (BigInt(afterSnowflake(stamp)) + 1n).toString(), timestamp: stamp.toISOString(), content: "Synthetic forum message", author: { id: "123456", username: "forum-fixture" } };
const threads = [0, 1, 2].map(index => ({ id: String(50001 + index), parent_id: "40001", name: `Post ${index + 1}`, type: 11, message_count: 2 + index,
  last_message_id: message.id, thread_metadata: { archived: index === 1 } }));
const requests: string[] = [];
let app: Awaited<ReturnType<typeof buildApp>> | undefined;
try {
  await mongoose.connect(config.MONGODB_URI, { dbName: database, maxPoolSize: 3, autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 15000 });
  const actors = await Account.insertMany(["denied", "readable"].map(alias => ({ alias, identifier: alias, status: "online" as const, autoScanEnabled: false,
    encryptedCredential: encryptCredential(JSON.stringify({ authorization: alias }), config.ACCOUNT_ENCRYPTION_KEY!) })));
  const servers = await Server.insertMany(actors.map(actor => ({ accountId: actor._id, providerGuildId: "10001", name: "Forum fixture" })));
  const parents = await Channel.insertMany(servers.map(server => ({ serverId: server._id, providerChannelId: "40001", name: "job-posting", category: "Projects", channelType: 15 })));
  await Channel.create({ serverId: servers[1]._id, providerChannelId: "40002", name: "showcase", channelType: 16 });
  await Channel.create({ serverId: servers[1]._id, providerChannelId: "40003", name: "private-forum", channelType: 15, restricted: true });
  const sessions = new MemorySessionStore();
  app = await buildApp(config, { sessions, enableScanWorker: false, enableChannelHistory: true,
    users: { findByLoginId: async () => null, findById: async () => ({ id: "admin", loginId: "fixture", passwordHash: "unused" }) },
    scanReader: session => async path => {
      requests.push(path);
      const url = new URL(path, "https://discord.com");
      if (path.includes("/threads/search?")) {
        if (session.authorization === "denied") throw new DiscordReadError(403, "Synthetic forum denial");
        const matching = threads.filter(thread => thread.name.toLowerCase().includes((url.searchParams.get("name") ?? "").toLowerCase()));
        const offset = Number(url.searchParams.get("offset")), limit = Number(url.searchParams.get("limit"));
        return { threads: matching.slice(offset, offset + limit), has_more: offset + limit < matching.length, total_results: matching.length };
      }
      assert.ok(!path.includes("/channels/40001/messages"), "Forum parents must never be read as message channels.");
      return [message];
    },
  });
  await app.ready();
  const cookies = { [cookieName(config)]: await sessions.create({ userId: "admin", remember: false }, 1200) };
  const get = (url: string) => app!.inject({ url, cookies });
  const endpoint = `/api/channels/${parents[0]._id}/posts`;
  assert.equal((await app.inject({ url: endpoint })).statusCode, 401);
  assert.equal((await get(endpoint + "?limit=26")).statusCode, 400);
  const listed = (await get(`/api/servers/${servers[0]._id}/channels`)).json().data;
  assert.ok(listed.some((channel: { type: number }) => channel.type === 15));
  assert.ok(listed.some((channel: { type: number }) => channel.type === 16));
  assert.ok(listed.every((channel: { name: string }) => channel.name !== "private-forum"));
  assert.equal((await get(`/api/channels/${parents[0]._id}/messages`)).statusCode, 400);
  const first = await get(endpoint + "?limit=2");
  assert.equal(first.statusCode, 200, first.body);
  assert.equal(first.json().data.length, 2); assert.equal(first.json().data[1].archived, true);
  assert.equal(first.json().pagination.hasMore, true); assert.equal(first.json().pagination.nextOffset, 2);
  const next = await get(endpoint + "?limit=2&offset=2");
  assert.equal(next.statusCode, 200, next.body); assert.equal(next.json().data.length, 1); assert.equal(next.json().pagination.hasMore, false);
  const search = await get(endpoint + "?q=Post%203");
  assert.equal(search.statusCode, 200, search.body); assert.equal(search.json().data[0].name, "Post 3");
  const after = (await get(`/api/servers/${servers[0]._id}/channels`)).json().data;
  assert.equal(after.filter((channel: { providerChannelId: string }) => channel.providerChannelId === "40001").length, 1);
  assert.ok(after.every((channel: { type: number }) => channel.type !== 11), "Forum posts stay inside their forum instead of flooding the sidebar.");
  const post = first.json().data[0];
  const info = await get(`/api/channels/${post.id}/details`);
  assert.equal(info.statusCode, 200); assert.equal(info.json().data.parentProviderChannelId, "40001");
  const chat = await get(`/api/channels/${post.id}/messages`);
  assert.equal(chat.statusCode, 200, chat.body); assert.equal(chat.json().data[0].text, message.content);
  assert.ok(requests.some(path => path.startsWith(`/channels/${post.providerChannelId}/messages?`)));
  assert.equal(await Channel.countDocuments({ serverId: servers[0]._id, channelType: 11 }), 0, "Denied memberships cannot receive forum metadata.");
  console.log("PASS: forum/media channels are visible, private forums are hidden, active+archived posts paginate/search, readable account fallback works, and a post opens real persisted messages.");
  const job = await ScanJob.create({ accountId: actors[1]._id, guildsComplete: true, refreshMembership: false, windowEndAt: new Date() });
  await runScanWorkflow({ jobId: String(job._id), accountId: String(actors[1]._id), pageSize: 100, pagesPerChannel: 1, discoverySeconds: 3600, checkpoint: async () => {},
    saveJob: async patch => { await ScanJob.updateOne({ _id: job._id }, { $set: patch }); },
    get: async path => path.endsWith("/threads/active") ? { threads: [threads[0], threads[2]] } : path.includes("/guilds/")
      ? [{ id: "40001", name: "job-posting", type: 15 }, { id: "40002", name: "showcase", type: 16 }, { id: "40003", name: "private-forum", type: 15 }]
      : [message],
  });
  const archived = await Channel.findOne({ serverId: servers[1]._id, providerChannelId: "50002" }).lean();
  assert.equal(archived?.present, true); assert.equal(archived?.threadArchived, true);
  assert.equal(await IndexedMessage.countDocuments({ sentAt: { $lt: new Date(Date.now() - 86400000) } }), 0);
  console.log("PASS: normal scans preserve archived forum posts and keep the 24-hour message retention boundary.");
} finally {
  await app?.close();
  if (mongoose.connection.readyState === 1) { assert.equal(mongoose.connection.name, database); assert.match(database, /^orbitsentry_forum_[a-f0-9]{14}$/); await mongoose.connection.dropDatabase(); }
  await mongoose.disconnect();
}
