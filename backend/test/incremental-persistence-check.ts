// Real worker/API/scheduler, controlled Discord pages, disposable MongoDB database only.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import mongoose from "mongoose";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { cookieName } from "../src/cookies.js";
import { Account, Channel, IndexedMessage, ScanJob, Server } from "../src/models/domain.js";
import { MemorySessionStore } from "../src/sessions.js";
import { DiscordReadError } from "../src/discord-reader.js";
import { afterSnowflake, scanWindow } from "../src/scan-window.js";
import { connectOpportunityTestDb } from "./opportunities-test-db.js";

const database = `orbitsentry_sync_${randomUUID().replaceAll("-", "").slice(0, 14)}`;
const config = loadConfig({ ...process.env, NODE_ENV: "test", ACCOUNT_ENCRYPTION_KEY: randomBytes(32).toString("base64"), SCAN_AUTO_ENABLED: "true", SCAN_INTERVAL_SECONDS: "10", SCAN_MESSAGE_LIMIT: "2", SCAN_PAGES_PER_CHANNEL: "1" });
let eventTime = Date.now() - 900000;
function message(text: string) {
  const timestamp = new Date(eventTime++).toISOString();
  return { id: (BigInt(afterSnowflake(new Date(timestamp))) + 1n).toString(), timestamp, content: text, author: { id: "123456789012345678", username: "test", avatar: "0123456789abcdef0123456789abcdef" } };
}
const history: Record<string, ReturnType<typeof message>[]> = {
  "20001": [message("one"), message("two"), message("three"), message("four")],
  "20003": [message("thread")], "50001": [message("news")], "50002": [], "50003": [message("private")],
};
const requests: string[] = [];
let blockCursor: string | undefined;
let entered = false;
let release = () => {};
let gate = Promise.resolve();
let app: Awaited<ReturnType<typeof buildApp>> | undefined;
let cookies: Record<string, string> = {};
let accountId = "";
async function until<T>(read: () => Promise<T>, predicate: (value: T) => boolean, label: string): Promise<T> {
  const deadline = Date.now() + Math.max(30000, Math.min(600000, Number(process.env.ORBIT_TEST_SCAN_WAIT_MS) || 120000));
  let last: T | undefined;
  while (Date.now() < deadline) { last = await read(); if (predicate(last)) return last; await sleep(100); }
  console.log(JSON.stringify({ waitingFor: label, state: last && typeof last === "object" ? Object.fromEntries(Object.entries(last).filter(([key]) => ["status", "phase", "progress", "yields", "historyRequests", "mappedServers", "mapComplete", "error"].includes(key))) : undefined, reads: requests.length }));
  throw new Error(`Timed out: ${label}`);
}
async function open(pages = 1) {
  const sessions = new MemorySessionStore();
  app = await buildApp({ ...config, SCAN_PAGES_PER_CHANNEL: pages }, {
    sessions, enableScanWorker: true,
    users: { findByLoginId: async () => null, findById: async () => ({ id: "admin", loginId: "test", passwordHash: "unused" }) },
    verifySession: async () => ({ id: "123456789012345678", username: "sync_test", avatar: null }),
    scanReader: (_session, checkpoint) => async (path) => {
      await checkpoint(); requests.push(path);
      if (path.includes("/users/")) return [{ id: "10001", name: "First server", icon: null }, { id: "10002", name: "Second server", icon: null }];
      if (path.endsWith("/threads/active")) return { threads: path.includes("10001") ? [{ id: "20003", name: "active-thread", type: 11, parent_id: "20001", last_message_id: history["20003"].at(-1)!.id }] : [] };
      if (path === "/guilds/10001/channels") return [{ id: "30001", name: "Community", type: 4 }, { id: "30002", name: "Lounge", type: 2, parent_id: "30001" }, { id: "20001", name: "general", type: 0, parent_id: "30001", last_message_id: history["20001"].at(-1)!.id }];
      if (path === "/guilds/10002/channels") return [{ id: "50001", name: "news", type: 5, last_message_id: history["50001"].at(-1)!.id }, { id: "50002", name: "empty", type: 0, last_message_id: null }, { id: "50003", name: "private", type: 0, last_message_id: history["50003"].at(-1)!.id }];
      const url = new URL(path, "https://discord.com");
      const channelId = url.pathname.split("/")[2];
      if (channelId === "50003") throw new DiscordReadError(403, "Synthetic permission denial.");
      if (channelId === "20001" && blockCursor === url.searchParams.get("after")) { entered = true; await gate; }
      const after = BigInt(url.searchParams.get("after")!);
      return (history[channelId] ?? []).filter((item) => BigInt(item.id) > after).slice(0, Number(url.searchParams.get("limit"))).reverse();
    },
  });
  cookies = { [cookieName(config)]: await sessions.create({ userId: "admin", remember: false }, 1200) };
  await app.ready();
}
const post = (url: string, payload?: object) => app!.inject({ method: "POST", url, cookies, ...(payload ? { payload } : {}) });
const terminal = (id: string) => until(() => ScanJob.findById(id).lean(), (job) => !!job && ["completed", "restricted", "failed", "cancelled"].includes(job.status), "job completion");
async function automaticAfter(previous: string) {
  await Account.updateOne({ _id: accountId }, { $set: { autoScanEnabled: true, nextScanAt: new Date(0) } });
  const next = await until(() => ScanJob.findOne({ accountId }).sort({ createdAt: -1 }).lean(), (job) => !!job && String(job._id) !== previous, "automatic job queued");
  await Account.updateOne({ _id: accountId }, { $set: { autoScanEnabled: false } });
  return terminal(String(next!._id));
}
async function manual() {
  const response = await post(`/api/accounts/${accountId}/scan`);
  assert.equal(response.statusCode, 202);
  await Account.updateOne({ _id: accountId }, { $set: { autoScanEnabled: false } });
  return terminal(response.json().data.id);
}
function append(text: string) { eventTime = Math.max(eventTime, Date.now() - 1000); const item = message(text); history["20001"].push(item); return item; }
try {
  await connectOpportunityTestDb(config, database);
  await Promise.all([Account.init(), Server.init(), Channel.init(), ScanJob.init(), IndexedMessage.init()]);
  await open();
  const imported = await post("/api/accounts/import", { cookieData: '{"token":"test-only-sync-session"}' });
  assert.equal(imported.statusCode, 201); accountId = imported.json().data.id;
  await Account.updateOne({ _id: accountId }, { $set: { autoScanEnabled: false } });
  const initial = await until(() => ScanJob.findOne({ accountId }).lean(), Boolean, "initial import scan queued");
  const first = await terminal(String(initial!._id));
  assert.equal(first?.automatic, true); assert.equal(first?.mappedServers, 2); assert.equal(first?.mappedChannels, 7);
  assert.equal(first?.messages, 4); assert.equal(first?.backlog, 1); assert.equal(first?.status, "restricted");
  const storedAuthor = await IndexedMessage.findOne().lean();
  assert.equal(storedAuthor?.authorId, "123456789012345678");
  assert.equal(storedAuthor?.authorAvatarHash, "0123456789abcdef0123456789abcdef");
  assert.equal(await Channel.countDocuments(), 7);
  assert.ok(await Channel.exists({ channelType: 2, name: "Lounge" }));
  assert.ok(await Channel.exists({ channelType: 4, name: "Community" }));
  assert.ok(await Channel.exists({ channelType: 11, name: "active-thread" }));
  const firstHistoryIndex = requests.findIndex((path) => path.startsWith("/channels/"));
  assert.ok(firstHistoryIndex > requests.indexOf("/guilds/10002/threads/active"), "All structure mapping must precede history reads.");
  assert.equal((await Channel.findOne({ providerChannelId: "20001" }).lean())?.messageCursor, history["20001"][1].id);
  const firstServer = await Server.findOne({ providerGuildId: "10001" }).lean();
  const structure = await app!.inject({ url: `/api/servers/${firstServer!._id}/structure`, cookies });
  assert.equal(structure.statusCode, 200); assert.equal(structure.json().data.length, 4);
  console.log("PASS: account import automatically maps both servers and all channel types before paged history.");

  const beforeSecond = requests.length;
  const second = await automaticAfter(String(first!._id));
  assert.equal(second?.messages, 2); assert.equal(second?.historyRequests, 1); assert.equal(second?.backlog, 0);
  assert.equal(requests.slice(beforeSecond).some((path) => path.includes("/users/")), false);
  assert.ok(requests.slice(beforeSecond).some((path) => path.includes(`after=${history["20001"][1].id}`)));
  assert.equal(await IndexedMessage.countDocuments(), 6);
  append("five");
  const third = await automaticAfter(String(second!._id));
  assert.equal(third?.messages, 1); assert.equal(third?.historyRequests, 1);
  assert.equal(await IndexedMessage.countDocuments(), 7);
  console.log("PASS: automatic continuation uses the saved cursor, appends new messages, and skips unchanged channels.");

  const six = append("six"), seven = append("seven"); append("eight"); const nine = append("nine");
  await app!.close(); await open(2);
  blockCursor = seven.id; entered = false; gate = new Promise<void>((resolve) => { release = resolve; });
  const partialResponse = await post(`/api/accounts/${accountId}/scan`);
  await Account.updateOne({ _id: accountId }, { $set: { autoScanEnabled: false } });
  const partialId = partialResponse.json().data.id;
  await until(async () => entered, Boolean, "second page blocked after first page commit");
  assert.ok(BigInt(seven.id) > BigInt(six.id));
  assert.equal((await Channel.findOne({ providerChannelId: "20001" }).lean())?.messageCursor, seven.id);
  assert.equal((await post(`/api/scan-jobs/${partialId}/pause`)).statusCode, 200);
  blockCursor = undefined; release(); await app!.close(); await open(2);
  const beforeResume = requests.length;
  assert.equal((await post(`/api/scan-jobs/${partialId}/resume`)).statusCode, 200);
  await Account.updateOne({ _id: accountId }, { $set: { autoScanEnabled: false } });
  assert.equal((await terminal(partialId))?.status, "completed");
  const resumed = requests.slice(beforeResume);
  assert.equal(resumed.some((path) => path.includes("/guilds/") || path.includes("/users/")), false);
  assert.ok(resumed.some((path) => path.includes(`after=${seven.id}`)));
  assert.equal((await Channel.findOne({ providerChannelId: "20001" }).lean())?.messageCursor, nine.id);
  console.log("PASS: pause and restart resume at the next page without repeating server/channel discovery.");

  const ten = append("ten");
  const originalWrite = IndexedMessage.bulkWrite;
  try {
    IndexedMessage.bulkWrite = async () => { throw new Error("Synthetic storage failure."); };
    assert.equal((await manual())?.status, "failed");
    assert.equal((await Channel.findOne({ providerChannelId: "20001" }).lean())?.messageCursor, nine.id);
  } finally { IndexedMessage.bulkWrite = originalWrite; }
  assert.equal((await manual())?.status, "completed");
  assert.equal((await Channel.findOne({ providerChannelId: "20001" }).lean())?.messageCursor, ten.id);
  assert.equal(await IndexedMessage.countDocuments(), 12);
  const account = await Account.findById(accountId).lean();
  assert.ok(account?.topologyMappedAt); assert.ok(account?.nextScanAt); assert.equal(account?.mappedChannels, 7);
  const countBeforeDisabled = await ScanJob.countDocuments();
  assert.equal((await post(`/api/accounts/${accountId}/auto-scan`, { enabled: false })).statusCode, 200);
  await Account.updateOne({ _id: accountId }, { $set: { nextScanAt: new Date(0) } });
  await app!.close(); await open(); await sleep(1500);
  assert.equal(await ScanJob.countDocuments(), countBeforeDisabled);
  const beforeEnabled = requests.length;
  assert.equal((await post(`/api/accounts/${accountId}/auto-scan`, { enabled: true })).statusCode, 200);
  const enabledJob = await until(() => ScanJob.findOne({ accountId }).sort({ createdAt: -1 }).lean(), (job) => !!job && job.automatic && job.createdAt > account!.updatedAt, "enabled automatic job");
  await Account.updateOne({ _id: accountId }, { $set: { autoScanEnabled: false } });
  const unchanged = await terminal(String(enabledJob!._id));
  assert.equal(unchanged?.historyRequests, 0); assert.equal(unchanged?.messages, 0);
  assert.equal(requests.slice(beforeEnabled).some((path) => path.startsWith("/channels/")), false);
  assert.equal((await post(`/api/accounts/${accountId}/disconnect`)).statusCode, 200);
  assert.equal(await Account.countDocuments(), 0); assert.equal(await IndexedMessage.countDocuments(), 0);
  console.log("PASS: failed writes preserve cursors; automatic controls persist through restart; unchanged runs perform zero history requests; disconnect cleans up.");
} finally {
  release(); await app?.close();
  if (mongoose.connection.readyState === 1) {
    assert.equal(mongoose.connection.name, database); assert.match(database, /^orbitsentry_sync_[a-f0-9]{14}$/);
    await mongoose.connection.dropDatabase();
  }
  await mongoose.disconnect();
}
