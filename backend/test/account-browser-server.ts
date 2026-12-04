// Explicit local browser-test fixture. This server is never imported by the application.
// Uses real MongoDB persistence in a disposable database and a controlled Discord identity.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { buildApp } from "../src/app.js";
import { ImportError } from "../src/account-import.js";
import { loadConfig } from "../src/config.js";
import { hashPassword } from "../src/passwords.js";
import { Account, Server, Channel, ScanJob, IndexedMessage, UserProfileNote } from "../src/models/domain.js";
import { DiscordReadError } from "../src/discord-reader.js";
import { MemorySessionStore } from "../src/sessions.js";
import { mongoAccounts } from "../src/account-store.js";
import { encryptCredential } from "../src/credential-vault.js";
import { afterSnowflake } from "../src/scan-window.js";
import { messageAuthorFields } from "../src/message-authors.js";
import { LiveEvents } from "../src/live-events.js";
import { notifyScan } from "../src/scan-notifications.js";
import { messageContentFields } from "../src/message-content.js";
import type { MessageData } from "../src/scan-engine.js";

const database = `communeai_test_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
const browserEvents = new LiveEvents();
const fixtureMessages = new Map<string, MessageData[]>();
const messageUiChannels = new Set<string>();
let delayNextMessagePage = false;
const profileRelationships = new Map<string, number>();
const profileActionCounts = { friend: 0, message: 0 };
const forumThreads = new Map<string, { id: string; name: string; type: number; parent_id: string; last_message_id: string; message_count: number; thread_metadata: { archived: boolean } }[]>();
for (const id of ["20001", "20002"]) {
  const timestamp = new Date(Date.now() - 60000).toISOString();
  fixtureMessages.set(id, [{ id: (BigInt(afterSnowflake(new Date(timestamp))) + (id === "20001" ? 1n : 2n)).toString(), content: "This message was indexed by the scan test worker.", author: { id: "123456789012345678", username: "scan_test", avatar: null, discriminator: "0001" }, timestamp }]);
}
const config = loadConfig({ ...process.env, NODE_ENV: "test", PORT: "4100", WEB_ORIGIN: "http://localhost:3000,http://localhost:3100,http://localhost:3200,http://127.0.0.1:3100,http://127.0.0.1:3200", ACCOUNT_ENCRYPTION_KEY: randomBytes(32).toString("base64"), LOGIN_ALLOWED_IPS: "", TRUST_PROXY: "" });
await mongoose.connect(config.MONGODB_URI, { dbName: database, serverSelectionTimeoutMS: 15000, ...(process.env.BROWSER_TEST_FORUMS === "1" ? { maxPoolSize: 3, autoCreate: false, autoIndex: false } : {}) });
if (process.env.BROWSER_TEST_FORUMS !== "1") await Promise.all([Account.init(), Server.init(), Channel.init(), ScanJob.init(), IndexedMessage.init(), UserProfileNote.init()]);
if (process.env.BROWSER_TEST_FLEET === "1") {
  const accounts = await Account.insertMany(Array.from({ length: 125 }, (_, index) => ({ alias: `Account ${String(index + 1).padStart(3, "0")}`, identifier: `@fleet_${index + 1}`,
    status: index === 2 ? "error" as const : "online" as const, issue: index === 2 ? "Synthetic reconnect required" : undefined,
    autoScanEnabled: false, servers: 1, channels: 2, mappedChannels: 2, lastSyncAt: new Date(Date.now() - index * 1000),
    topologyMappedAt: new Date(), encryptedCredential: encryptCredential('{"authorization":"test-only-account-session"}', config.ACCOUNT_ENCRYPTION_KEY!) })));
  const servers = await Server.insertMany(accounts.map((account) => ({ accountId: account._id, providerGuildId: "10001", name: "Shared Fleet Community", channels: 2, channelsMappedJobId: "fleet-fixture", status: "monitored" as const, iconHash: null })));
  const channels = await Channel.insertMany(servers.flatMap((server) => ["20001", "20002"].map((id) => ({ serverId: server._id, providerChannelId: id, name: id === "20001" ? "general" : "updates", channelType: 0, restricted: false }))));
  await IndexedMessage.insertMany(channels.map((channel) => { const message = fixtureMessages.get(channel.providerChannelId!)![0]; return { channelId: channel._id, providerMessageId: message.id, author: message.author.username, ...messageAuthorFields(message.author), text: message.content, sentAt: new Date(message.timestamp) }; }));
  await ScanJob.insertMany(accounts.map((account, index) => ({ accountId: account._id, account: account.alias, status: index === 0 ? "processing" as const : index === 1 ? "queued" as const : index === 2 ? "failed" as const : index === 4 ? "paused" as const : "completed" as const,
    active: index === 0 || index === 1 || index === 4, progress: index === 0 ? 42 : index === 1 ? 0 : index === 4 ? 63 : 100,
    leaseId: "fleet-ui-fixture", leaseUntil: new Date(Date.now() + 3600000), servers: 1, channels: 2, mappedChannels: 2, phase: "messages", messages: 2, historyRequests: 2 })));
}
if (process.env.BROWSER_TEST_CATALOG === "1") {
  const accounts = await Account.insertMany(["First connected account", "Second connected account"].map((alias) => ({ alias, identifier: "@browser_test", status: "online" as const,
    autoScanEnabled: false, servers: 1, channels: 2, mappedChannels: 4, topologyMappedAt: new Date(),
    encryptedCredential: encryptCredential('{"authorization":"test-only-account-session"}', config.ACCOUNT_ENCRYPTION_KEY!) })));
  for (const account of accounts) {
    const server = await Server.create({ accountId: account._id, providerGuildId: "10001", name: "Shared Test Community", channels: 4, mappedChannels: 4, channelsMappedJobId: "browser-fixture", status: "monitored" });
    await Channel.create([{ serverId: server._id, providerChannelId: "30001", name: "Community", channelType: 4 }, { serverId: server._id, providerChannelId: "30002", name: "Voice lounge", channelType: 2 }]);
    for (const id of ["20001", "20002"]) {
      const channel = await Channel.create({ serverId: server._id, providerChannelId: id, channelType: 0, name: id === "20001" ? "general" : "updates", category: "Community", restricted: false });
      for (const message of fixtureMessages.get(id)!) await IndexedMessage.create({ channelId: channel._id, providerMessageId: message.id, author: message.author.username,
        ...messageAuthorFields(message.author), text: message.content, sentAt: new Date(message.timestamp) });
    }
    await ScanJob.create({ accountId: account._id, account: account.alias, active: false, status: "completed", phase: "complete", progress: 100, servers: 1, channels: 2, mappedChannels: 4, messages: 2 });
  }
}
if (process.env.BROWSER_TEST_FORUMS === "1") {
  const servers = await Server.find().lean();
  for (const server of servers) await Channel.insertMany([
    { serverId: server._id, providerChannelId: "40001", name: "job-posting", channelType: 15, category: "Opportunities", description: "Browse community projects and open a post to read the conversation." },
    { serverId: server._id, providerChannelId: "40002", name: "showcase", channelType: 16, category: "Community" },
    { serverId: server._id, providerChannelId: "40003", name: "private-forum", channelType: 15, restricted: true, category: "Private" },
  ]);
  for (const parent of ["40001", "40002"]) {
    const serial = parent === "40001" ? 1n : 1000n;
    const posts = Array.from({ length: parent === "40001" ? 35 : 2 }, (_, index) => {
      const created = new Date(Date.now() - 3600000 + index * 1000);
      const id = (BigInt(afterSnowflake(created)) + serial).toString();
      const messages = Array.from({ length: 3 }, (_, messageIndex) => {
        const timestamp = new Date(Date.now() - 60000 + index * 100 + messageIndex).toISOString();
        return { id: (BigInt(afterSnowflake(new Date(timestamp))) + serial + BigInt(messageIndex)).toString(), timestamp, content: `Forum conversation ${index + 1}, message ${messageIndex + 1}.`, author: { id: "123456789012345678", username: "forum_fixture", global_name: "Community Member", avatar: null } };
      });
      fixtureMessages.set(id, messages);
      return { id, parent_id: parent, type: 11, name: parent === "40002" ? `Showcase ${index + 1}` : index === 0 ? "Looking for a React developer" : `Community project ${String(index + 1).padStart(2, "0")}`,
        last_message_id: messages.at(-1)!.id, message_count: 2 + index, thread_metadata: { archived: index % 3 === 0 } };
    });
    forumThreads.set(parent, posts);
  }
}
if (process.env.BROWSER_TEST_MESSAGES_UI === "1") {
  const targets = await Channel.find({ providerChannelId: "20001" }).lean();
  const end = Date.now() - 2000;
  const messages: MessageData[] = Array.from({ length: 360 }, (_, index) => {
    const timestamp = new Date(end - (359 - index) * 1000).toISOString();
    return { id: (BigInt(afterSnowflake(new Date(timestamp))) + 1n).toString(), timestamp, content: `Conversation message ${index + 1}. All indexed messages should remain reachable.`,
      author: { id: index % 2 ? "123456789012345678" : "223456789012345678", username: index % 2 ? "fixture_author" : "second_author", global_name: index % 2 ? "Fixture Author" : "Second Author", avatar: null, discriminator: index % 2 ? "0001" : "0002" },
      attachments: [], embeds: [], mentions: [], type: 0 };
  });
  messages[359].content = "**Release update**\nThis is *formatted text* with `inline code`.\n\n> A readable quoted message.\n\n- First item\n- Second item\n\n||A hidden spoiler||\n\n```js\nconst ready = true;\n```";
  messages[358].content = ""; messages[358].embeds = [{ title: "Embedded project update", description: "**Ready to review**\nThe embed body is preserved.", color: 0x7399dc, fields: [{ name: "Status", value: "Ready", inline: true }] }];
  messages[357].content = ""; messages[357].attachments = [{ id: "30001", filename: "community-image.png", url: "https://cdn.discordapp.com/embed/avatars/3.png", content_type: "image/png", width: 256, height: 256, size: 4096 }];
  fixtureMessages.set("20001", messages);
  await IndexedMessage.deleteMany({ channelId: { $in: targets.map(channel => channel._id) } });
  for (const channel of targets) {
    messageUiChannels.add(String(channel._id));
    await IndexedMessage.insertMany(messages.map(message => ({ channelId: channel._id, providerMessageId: message.id, author: message.author.global_name || message.author.username,
      ...messageAuthorFields(message.author), ...messageContentFields(message), text: message.content, sentAt: new Date(message.timestamp) })));
  }
}
if (process.env.BROWSER_TEST_WARNINGS === "1") {
  const accounts = await Account.find().sort({ _id: 1 }).lean();
  for (const [index, account] of accounts.entries()) {
    await Account.updateOne({ _id: account._id }, { $set: { identifier: index === 0 ? "@colter_james_0016" : "@night.owl.dev",
      issue: `${index === 0 ? 10 : 86} server/channel resources were inaccessible and skipped.` } });
    await ScanJob.updateOne({ accountId: account._id }, { $set: { status: "processing", active: true, progress: index === 0 ? 62 : 90,
      messages: index === 0 ? 1218 : 511, historyRequests: index === 0 ? 51 : 81, leaseId: "warning-position-fixture", leaseUntil: new Date(Date.now() + 3600000) } });
  }
}
if (process.env.BROWSER_TEST_HISTORY_RETRY === "1") {
  await Channel.updateMany({ providerChannelId: "20002" }, { $set: { historyError: "Discord returned an invalid scan response.",
    historyRetryAt: new Date(Date.now() + 60000), backlog: true } });
  await IndexedMessage.deleteMany({ channelId: { $in: (await Channel.find({ providerChannelId: "20002" }).select("_id").lean()).map(c => c._id) } });
}
if (process.env.BROWSER_TEST_SCAN_HISTORY === "1") {
  const accounts = await Account.find().sort({ _id: 1 }).lean();
  await ScanJob.insertMany(Array.from({ length: 31 }, (_, index) => {
    const account = accounts[index % accounts.length];
    const lastActivity = new Date(Date.now() - (index + 1) * 5 * 60000);
    return { accountId: account._id, account: account.alias, active: false, automatic: true,
      status: (["completed", "failed", "restricted", "cancelled"] as const)[index < 4 ? index : 0],
      phase: "complete", progress: index === 1 ? 45 : 100, servers: 7, mappedChannels: 884,
      messages: index === 0 ? 1218 : index * 17, historyRequests: index === 0 ? 51 : index * 2,
      alreadyScanned: 820, skipped: index === 2 ? 10 : 0, backlog: 0,
      error: index === 1 ? "Synthetic network interruption. Retry to continue from the saved position." : undefined,
      windowStartAt: new Date(lastActivity.getTime() - 86400000), windowEndAt: lastActivity,
      createdAt: lastActivity, updatedAt: lastActivity };
  }));
}
if (process.env.BROWSER_TEST_SERVERS_UI === "1") {
  const accounts = await Account.find().sort({ _id: 1 }).lean();
  for (const [index, account] of accounts.entries()) await Account.updateOne({ _id: account._id }, { $set: {
    providerUserId: String(100000000000000000n + BigInt(index)), discriminator: String(index + 1).padStart(4, "0"), avatarCheckedAt: new Date(),
  } });
  const names = ["Aurora Builders", "Design Circle", "Developer Hub", "Field Notes", "Game Studio", "Indie Creators", "Launch Club", "Maker Space", "Open Source", "Product Collective", "Research Room", "Studio North", "Tech Lounge", "Weekend Workshop"];
  for (const [index, name] of names.entries()) {
    const providerGuildId = String(60000 + index);
    for (const account of index === 0 ? accounts : [accounts[index % accounts.length]]) {
      const server = await Server.create({ accountId: account._id, providerGuildId, name, members: 128 + index * 21, iconHash: null,
        description: "A shared space for project updates, discussions, and community events.",
        status: index === names.length - 1 ? "not-scanned" : "monitored", channelsMappedJobId: index === names.length - 1 ? undefined : "server-ui-fixture", lastScannedAt: new Date() });
      await Channel.insertMany([{ name: "Community", type: 4 }, { name: "general", type: 0 }, { name: "updates", type: 5 }, { name: "Voice lounge", type: 2 }, { name: "moderators", type: 0 }].map((channel, channelIndex) => ({
        serverId: server._id, providerChannelId: `${providerGuildId}${channelIndex}`, name: channel.name, channelType: channel.type,
        category: channel.type === 4 ? "" : "Community", parentProviderChannelId: channel.type === 4 ? undefined : `${providerGuildId}0`, restricted: channel.name === "moderators",
      })));
    }
  }
}
if (process.env.BROWSER_TEST_PROGRESS === "1") {
  const active = await Account.create({ alias: "Live totals test", identifier: "@live-totals-test", providerUserId: "100000000000000001", status: "online", servers: 0, channels: 0, encryptedCredential: encryptCredential('{"authorization":"test-only-account-session"}', config.ACCOUNT_ENCRYPTION_KEY!) });
  await Account.create({ alias: "Reconnect test", identifier: "@reconnect-test", providerUserId: "100000000000000002", status: "offline", issue: "Disconnected. Import a valid session to reconnect." });
  await ScanJob.create({ accountId: active._id, account: active.alias, status: "processing", active: true, leaseId: "controlled-progress-fixture", leaseUntil: new Date(Date.now() + 3600000), progress: 7, servers: 21, channels: 47, messages: 2130 });
}
const user = { id: "browser-test-admin", loginId: "browser-test", passwordHash: await hashPassword("browser-test-password") };
let staleReadArmed = false;
let staleReadWaiting = false;
let staleReadReturned = false;
let failNextDisconnect = false;
let releaseRead: (() => void) | undefined;
let readGate = Promise.resolve();
const app = await buildApp(config, {
  events: browserEvents,
  accounts: process.env.BROWSER_TEST_DISCONNECT_RACE === "1" ? {
    ...mongoAccounts,
    async list() {
      const snapshot = await mongoAccounts.list();
      if (staleReadArmed) {
        staleReadArmed = false; staleReadWaiting = true;
        await readGate;
        staleReadWaiting = false; staleReadReturned = true;
      }
      return snapshot;
    },
    async disconnect(id, stopScans) {
      await new Promise((resolve) => setTimeout(resolve, 750));
      if (failNextDisconnect) { failNextDisconnect = false; throw new Error("Synthetic disconnect failure. Please retry."); }
      return mongoAccounts.disconnect(id, stopScans);
    },
  } : undefined,
  sessions: new MemorySessionStore(),
  enableChannelHistory: process.env.BROWSER_TEST_FORUMS === "1" ? true : undefined,
  profilePresence: process.env.BROWSER_TEST_PROFILE_ACTIONS === "1" ? { get: async () => ({ status: "idle", customStatus: { text: "The whole world is our stage.", emoji: "🌍" } }), disconnect: () => {}, close: () => {} } : undefined,
  profileActionTransport: process.env.BROWSER_TEST_PROFILE_ACTIONS === "1" ? async (url, options) => {
    if (String(url).includes("/relationships/")) {
      assert.equal(options?.method, "PUT"); assert.equal(options?.body, "{}"); profileActionCounts.friend++;
      profileRelationships.set(String(url).split("/").at(-1)!, 4); return new Response(null, { status: 204 });
    }
    assert.equal(String(url), "https://discord.com/api/v10/users/@me/channels"); assert.equal(options?.method, "POST");
    assert.deepEqual(Object.keys(JSON.parse(String(options?.body))), ["recipients"]); profileActionCounts.message++;
    return new Response('{"id":"333456789012345678"}');
  } : undefined,
  enableScanWorker: process.env.BROWSER_TEST_FLEET !== "1" && process.env.BROWSER_TEST_WARNINGS !== "1",
  scanReader: (_session, checkpoint) => async (path) => {
    await checkpoint();
    if (path.includes("/threads/search?")) {
      const url = new URL(path, "https://discord.com");
      const list = (forumThreads.get(url.pathname.split("/")[2]) ?? []).filter(post => post.name.toLowerCase().includes((url.searchParams.get("name") ?? "").toLowerCase()));
      const offset = Number(url.searchParams.get("offset") ?? 0), limit = Number(url.searchParams.get("limit") ?? 25);
      return { threads: list.slice(offset, offset + limit), has_more: offset + limit < list.length, total_results: list.length };
    }
    if (process.env.BROWSER_TEST_MESSAGES_UI === "1") {
      if (path === "/users/@me/relationships") return [...profileRelationships].map(([id, type]) => ({ id, type }));
      const target = path.match(/^\/users\/(\d+)\/profile\?/)?.[1];
      if (target && process.env.BROWSER_TEST_PROFILE_ACTIONS === "1") return {
        user: { id: target, username: "fixture_author", global_name: "Fixture Author", avatar: null, discriminator: "0001" },
        user_profile: { bio: "", accent_color: 0x142447 }, badges: [],
        connected_accounts: [{ id: "example", type: "github", name: "ExampleDeveloper", verified: true }, { id: "12345", type: "roblox", name: "ExamplePlayer", verified: true }, { id: "example_stream", type: "twitch", name: "ExampleStreamer" }],
      };
      const user = path.match(/^\/users\/(\d+)$/)?.[1];
      if (user) return { id: user, username: user === "123456789012345678" ? "fixture_author" : "second_author", global_name: user === "123456789012345678" ? "Fixture Author" : "Second Author", avatar: null, discriminator: user === "123456789012345678" ? "0001" : "0002", accent_color: 0x354052, bio: "👋 Building useful communities." };
      if (/^\/guilds\/\d+\/members\/\d+$/.test(path)) return { joined_at: "2022-07-15T12:00:00Z", roles: ["30001", "30002"] };
      if (/^\/guilds\/\d+\/roles$/.test(path)) return [{ id: "30001", name: "Member", color: 0, position: 1 }, { id: "30002", name: "Creator", color: 0xff00ff, unicode_emoji: "😎", position: 2 }];
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
    await checkpoint();
    if (path.includes("/users/")) return [{ id: process.env.BROWSER_TEST_GUILD_ID ?? "10001", name: "Scan Test Community", approximate_member_count: 20, icon: process.env.BROWSER_TEST_GUILD_ICON ?? null }];
    if (path.endsWith("/threads/active")) return { threads: [] };
    if (path.includes("/guilds/")) return [{ id: "30001", type: 4, name: "Community" }, { id: "30002", type: 2, name: "Voice lounge", parent_id: "30001" }, { id: "20001", type: 0, name: "general", parent_id: "30001", last_message_id: fixtureMessages.get("20001")!.at(-1)!.id }, { id: "20002", type: 0, name: "updates", parent_id: "30001", last_message_id: fixtureMessages.get("20002")!.at(-1)!.id }];
    if (path.includes("/channels/")) {
      if (process.env.BROWSER_TEST_DENIED === "1" && path.startsWith("/channels/20002/")) throw new DiscordReadError(403, "Synthetic denied history.");
      const url = new URL(path, "https://discord.com");
      const after = url.searchParams.get("after"), before = url.searchParams.get("before"), limit = Number(url.searchParams.get("limit"));
      const eligible = (fixtureMessages.get(url.pathname.split("/")[2]) ?? []).filter(message => (!after || BigInt(message.id) > BigInt(after)) && (!before || BigInt(message.id) < BigInt(before)));
      return (after ? eligible.slice(0, limit) : eligible.slice(-limit)).reverse();
    }
    throw new DiscordReadError(404, "Unknown test resource.");
  },
  users: { findByLoginId: async (id) => id === user.loginId ? user : null, findById: async (id) => id === user.id ? user : null },
  verifySession: async (session) => {
    if (session.authorization === "test-only-broken-avatar-session") return { id: "123456789012345679", username: "broken_avatar_test", global_name: "Broken Avatar Test", avatar: "00000000000000000000000000000000" };
    if (session.authorization !== "test-only-account-session") throw new ImportError("Discord rejected this test session.", 422);
    return { id: "123456789012345678", username: "browser_test", global_name: "Browser Test Account", avatar: null };
  },
});
app.addHook("onResponse", async (request, reply) => {
  if (request.url.endsWith("/disconnect") && reply.statusCode === 200 && staleReadWaiting) setTimeout(() => releaseRead?.(), 1200);
});
if (process.env.BROWSER_TEST_SERVER_ICONS === "1") app.addHook("onSend", async (request, _reply, payload) => {
  if (request.url !== "/api/servers" || typeof payload !== "string") return payload;
  const result = JSON.parse(payload);
  if (Array.isArray(result.data)) result.data = result.data.map((server: object, index: number) => ({ ...server,
    iconUrl: index % 3 === 0 ? undefined : `https://cdn.discordapp.com/embed/avatars/${index % 6}.png`,
  }));
  return JSON.stringify(result);
});
app.addHook("onRequest", async (request) => {
  const id = request.url.match(/^\/api\/channels\/([a-f\d]{24})\/messages$/i)?.[1];
  if (delayNextMessagePage && id && messageUiChannels.has(id)) { delayNextMessagePage = false; await new Promise(resolve => setTimeout(resolve, 1800)); }
});
app.post("/__test/delay-message-page", { preHandler: app.requireUser }, async () => { delayNextMessagePage = true; return { ok: true }; });
app.get("/__test/profile-actions", { preHandler: app.requireUser }, async () => profileActionCounts);
app.post("/__test/messages-update", { preHandler: app.requireUser }, async () => {
  const channels = await Channel.find({ providerChannelId: "20001" }).lean();
  const timestamp = new Date(Date.now() - 1).toISOString();
  const message: MessageData = { id: (BigInt(afterSnowflake(new Date(timestamp))) + 1n).toString(), timestamp, content: "A live message arrived without replacing older loaded history.", author: { id: "123456789012345678", username: "fixture_author", global_name: "Fixture Author", avatar: null, discriminator: "0001" } };
  fixtureMessages.get("20001")!.push(message);
  await IndexedMessage.insertMany(channels.map(channel => ({ channelId: channel._id, providerMessageId: message.id, author: message.author.global_name,
    ...messageAuthorFields(message.author), ...messageContentFields(message), text: message.content, sentAt: new Date(timestamp) })));
  const job = await ScanJob.findOneAndUpdate({ active: true }, { $inc: { messages: 1 } }, { returnDocument: "after" });
  if (job) browserEvents.publish("scan", { id: String(job._id), accountId: String(job.accountId), account: job.account, server: "Syncing #general", status: job.status,
    progress: job.progress, channels: job.channels, messages: job.messages, lastActivity: job.updatedAt.toISOString() });
  return { ok: true };
});
app.post("/__test/disconnect-race", { preHandler: app.requireUser }, async () => {
  staleReadArmed = true; staleReadReturned = false; failNextDisconnect = true;
  readGate = new Promise<void>((resolve) => { releaseRead = resolve; });
  await ScanJob.updateOne({ leaseId: "controlled-progress-fixture" }, { $set: { status: "failed", active: false, error: "Synthetic historical scan failure." } });
  return { ok: true };
});
app.get("/__test/disconnect-race", { preHandler: app.requireUser }, async () => {
  const account = await Account.findOne({ alias: "Live totals test" }).select("+encryptedCredential").lean();
  return { waiting: staleReadWaiting, returned: staleReadReturned, exists: !!account, status: account?.status, hasCredential: !!account?.encryptedCredential, activeJobs: account ? await ScanJob.countDocuments({ accountId: account._id, active: true }) : 0 };
});
app.post("/__test/cleanup", { preHandler: app.requireUser }, async () => {
  setTimeout(() => { void cleanup(); }, 100);
  return { ok: true };
});
app.post("/__test/new-message", { preHandler: app.requireUser }, async () => {
  const timestamp = new Date(Date.now() - 1000).toISOString();
  fixtureMessages.get("20001")!.push({ id: (BigInt(afterSnowflake(new Date(timestamp))) + 1n).toString(), content: "New message collected by automatic incremental sync.", author: { username: "scan_test" }, timestamp });
  return { ok: true };
});
app.post("/__test/fleet-update", { preHandler: app.requireUser }, async () => {
  const account = await Account.findOne({ alias: "Account 101" }).lean();
  assert.ok(account);
  const job = await ScanJob.findOneAndUpdate({ accountId: account._id }, { $set: { messages: 5, status: "processing", progress: 55, active: true } }, { returnDocument: "after" });
  assert.ok(job);
  browserEvents.publish("scan", { id: String(job._id), accountId: String(job.accountId), account: job.account, server: "Syncing #general", status: job.status, progress: job.progress,
    servers: job.servers, channels: job.channels, mappedChannels: job.mappedChannels, messages: job.messages, skipped: 0, historyRequests: job.historyRequests, phase: "messages", lastActivity: job.updatedAt.toISOString() });
  await notifyScan(browserEvents, job, { messages: 5, server: "#general" });
  return { ok: true };
});
await app.listen({ host: "127.0.0.1", port: 4100 });
console.log("Browser-test API ready on 127.0.0.1:4100 (controlled Discord identity; isolated MongoDB database).");
async function cleanup() {
  releaseRead?.();
  await app.close();
  assert.equal(mongoose.connection.name, database);
  assert.match(database, /^communeai_test_[a-f0-9]{16}$/);
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  process.exit(0);
}
process.on("SIGINT", () => void cleanup());
process.on("SIGTERM", () => void cleanup());
// Allows graceful cleanup from piped shells on Windows where Ctrl+C terminates the process tree.
process.stdin.setEncoding("utf8");
process.stdin.on("data", (command: string) => { if (command.trim() === "cleanup") void cleanup(); });
