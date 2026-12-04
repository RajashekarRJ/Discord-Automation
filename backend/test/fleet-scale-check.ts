// Real MongoDB + authenticated HTTP/SSE, 120 synthetic accounts; never touches application data or Discord.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import mongoose from "mongoose";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { cookieName } from "../src/cookies.js";
import { Account, Channel, IndexedMessage, ScanJob, Server, ScanNotification, NotificationReceipt } from "../src/models/domain.js";
import { MemorySessionStore } from "../src/sessions.js";
import { MongoScanService } from "../src/scan-service.js";
import { LiveEvents } from "../src/live-events.js";
import { notifyScan } from "../src/scan-notifications.js";
import { encryptCredential } from "../src/credential-vault.js";
import { afterSnowflake } from "../src/scan-window.js";

const database = `orbitsentry_fleet_${randomUUID().replaceAll("-", "").slice(0, 14)}`;
const config = loadConfig({ ...process.env, NODE_ENV: "test", ACCOUNT_ENCRYPTION_KEY: randomBytes(32).toString("base64"), SCAN_ACCOUNT_CONCURRENCY: "8" });
const sessions = new MemorySessionStore(); const events = new LiveEvents();
let release = () => {}; let released = false; const gate = new Promise<void>((resolve) => { release = () => { released = true; resolve(); }; });
const calls = new Map<number, string[]>();
const received: { event: { type: string; data: Record<string, unknown>; at: string }; arrived: number }[] = [];
let app: Awaited<ReturnType<typeof buildApp>> | undefined;
let readerTask: Promise<void> | undefined;
const streamAbort = new AbortController();
async function until<T>(read: () => Promise<T>, done: (value: T) => boolean, label: string, milliseconds = 180000) {
  const deadline = Date.now() + milliseconds;
  while (Date.now() < deadline) { const value = await read(); if (done(value)) return value; await sleep(100); }
  throw new Error(`Timed out: ${label}`);
}
try {
  await mongoose.connect(config.MONGODB_URI, { dbName: database, serverSelectionTimeoutMS: 15000 });
  await Promise.all([Account.init(), Server.init(), Channel.init(), ScanJob.init(), IndexedMessage.init(), ScanNotification.init(), NotificationReceipt.init()]);
  const histories = Array.from({ length: 120 }, (_, index) => Array.from({ length: index < 2 ? 12 : 1 }, (_, page) => {
    const timestamp = new Date(Date.now() - 120000 + page * 100).toISOString();
    return { id: (BigInt(afterSnowflake(new Date(timestamp))) + 1n).toString(), timestamp, content: "Synthetic fleet message", author: { username: "fleet_test", id: "123456789012345678" } };
  }));
  const accounts = await Account.insertMany(histories.map((_, index) => ({ alias: `Fleet ${String(index).padStart(3, "0")}`, identifier: `@fixture_${index}`, status: "online" as const, autoScanEnabled: true,
    topologyMappedAt: new Date(), nextDiscoveryAt: new Date(Date.now() + 3600000), nextScanAt: new Date(0),
    encryptedCredential: encryptCredential(JSON.stringify({ authorization: `fixture-${index}` }), config.ACCOUNT_ENCRYPTION_KEY!) })));
  const servers = await Server.insertMany(accounts.map((account, index) => ({ accountId: account._id, name: "Fixture guild", providerGuildId: String(10000 + index) })));
  const channels = await Channel.insertMany(servers.map((server, index) => ({ serverId: server._id, name: "general", providerChannelId: String(20000 + index), channelType: 0, present: true, providerLastMessageId: histories[index].at(-1)!.id })));
  const service = new MongoScanService(config.ACCOUNT_ENCRYPTION_KEY, 1, 0, (session) => async (path) => {
    const index = Number(session.authorization!.split("-")[1]);
    assert.ok(index >= 0 && index < 120);
    if (path.endsWith("/threads/active")) return { threads: [] };
    if (path.includes("/guilds/")) return [{ id: String(20000 + index), name: "general", type: 0, last_message_id: histories[index].at(-1)!.id }];
    const cursor = new URL(path, "https://discord.com").searchParams.get("after")!;
    const recorded = calls.get(index) ?? []; recorded.push(cursor); calls.set(index, recorded);
    if (index === 0 && cursor === histories[0][0].id && !released) await gate;
    return histories[index].filter((message) => BigInt(message.id) > BigInt(cursor)).slice(0, 1);
  }, { automatic: true, intervalSeconds: 3600, discoverySeconds: 3600, pagesPerChannel: 100, accountConcurrency: 8, sliceRequests: 4, sliceMs: 60000, events });
  const options = { scans: service, events, sessions, enableScanWorker: false,
    users: { findByLoginId: async () => null, findById: async (id: string) => ({ id, loginId: "test", passwordHash: "unused" }) } };
  app = await buildApp(config, options); await app.listen({ host: "127.0.0.1", port: 0 });
  const token = await sessions.create({ userId: "first-admin", remember: false }, 1800);
  const cookies = { [cookieName(config)]: token };
  const address = app.server.address(); assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  assert.equal((await fetch(`${base}/api/live`)).status, 401);
  const response = await fetch(`${base}/api/live`, { headers: { Cookie: `${cookieName(config)}=${token}`, Origin: "http://localhost:3000" }, signal: streamAbort.signal });
  assert.equal(response.status, 200); assert.ok(response.headers.get("content-type")?.includes("text/event-stream"));
  assert.equal(response.headers.get("access-control-allow-origin"), "http://localhost:3000");
  readerTask = (async () => {
    let pending = "";
    const decoder = new TextDecoder();
    for await (const chunk of response.body!) {
      pending += decoder.decode(chunk, { stream: true });
      let split = pending.indexOf("\n\n");
      while (split >= 0) {
        const frame = pending.slice(0, split); pending = pending.slice(split + 2);
        if (frame.includes("event: update")) {
          const json = frame.split("\n").find((line) => line.startsWith("data: "));
          if (json) received.push({ event: JSON.parse(json.slice(6)), arrived: Date.now() });
        }
        split = pending.indexOf("\n\n");
      }
    }
  })().catch((error) => { if (!streamAbort.signal.aborted) throw error; });
  const started = Date.now(); service.startWorker();
  await until(() => ScanJob.countDocuments(), (count) => count === 120, "batch scheduling 120 due accounts");
  assert.ok((await service.list()).length >= 120, "Every account's latest job must be returned.");
  const firstNotice = await until(async () => received.find((item) => item.event.type === "notification" && item.event.data.accountId === String(accounts[0]._id)), Boolean, "notification before blocked job completes");
  assert.ok(firstNotice);
  const blocked = await ScanJob.findOne({ accountId: accounts[0]._id }).lean(); assert.equal(blocked?.status, "processing");
  assert.equal(blocked?.messages, 1);
  assert.ok(firstNotice.arrived - Date.parse(firstNotice.event.at) < 3000);
  console.log(`PASS: saved-page notification delivered over authenticated SSE before job completion (${firstNotice.arrived - Date.parse(firstNotice.event.at)} ms local delivery).`);
  await until(() => ScanJob.countDocuments({ accountId: { $nin: accounts.slice(0, 2).map((account) => account._id) }, status: "completed" }), (count) => count === 118, "all short accounts finish while the first account remains blocked");
  await until(() => ScanJob.findOne({ accountId: accounts[1]._id }).lean(), (job) => job?.status === "completed", "time-sliced long account completes");
  const long = await ScanJob.findOne({ accountId: accounts[1]._id }).lean(); assert.ok((long?.yields ?? 0) >= 1);
  assert.equal(long?.messages, 12);
  assert.equal(new Set(calls.get(1)).size, calls.get(1)!.length, "Committed pages must not be requested again after yielding.");
  console.log(`PASS: 120-account queue retains all states; 118 short scans progress independently; long scans yield and keep exact cursors (${Math.round((Date.now() - started) / 1000)} s controlled run).`);
  const pause = await app.inject({ method: "POST", url: "/api/accounts/actions", cookies, payload: { accountIds: accounts.map((account) => String(account._id)), action: "pause" } });
  assert.equal(pause.statusCode, 200); assert.equal(pause.json().data.accepted, 120);
  assert.equal((await ScanJob.findById(blocked!._id).lean())?.status, "paused");
  assert.equal((await Channel.findById(channels[0]._id).lean())?.messageCursor, histories[0][0].id);
  let cursor: string | null = null; const ids = new Set<string>(); let total = 0;
  do {
    const page: { data: { id: string }[]; nextCursor: string | null } = (await app.inject({ url: `/api/notifications?limit=50${cursor ? `&before=${encodeURIComponent(cursor)}` : ""}`, cookies })).json();
    assert.ok(Array.isArray(page.data)); total += page.data.length; for (const note of page.data) ids.add(note.id); cursor = page.nextCursor;
  } while (cursor);
  assert.equal(total, 120); assert.equal(ids.size, 120);
  const notes = (await app.inject({ url: "/api/notifications", cookies })).json();
  const note = notes.data[0]; const originalTime = note.time;
  assert.equal((await app.inject({ method: "POST", url: "/api/notifications/read", cookies, payload: { items: [{ id: note.id, time: note.time }] } })).statusCode, 200);
  assert.equal((await app.inject({ url: "/api/notifications", cookies })).json().unread, 119);
  const otherToken = await sessions.create({ userId: "second-admin", remember: false }, 1800);
  assert.equal((await app.inject({ url: "/api/notifications", cookies: { [cookieName(config)]: otherToken } })).json().unread, 120);
  const sourceJob = await ScanJob.findById(note.jobId).lean(); assert.ok(sourceJob);
  await notifyScan(events, sourceJob, { messages: note.messages + 1, server: "Synthetic update" });
  await app.inject({ method: "POST", url: "/api/notifications/read", cookies, payload: { items: [{ id: note.id, time: originalTime }] } });
  assert.equal((await app.inject({ url: "/api/notifications", cookies })).json().unread, 120, "Reading an older revision must not hide new updates.");
  const keep = (await app.inject({ url: "/api/notifications", cookies })).json().data[1];
  await app.inject({ method: "POST", url: "/api/notifications/read", cookies, payload: { items: [{ id: keep.id, time: keep.time }] } });
  release();
  assert.equal((await app.inject({ method: "POST", url: "/api/accounts/actions", cookies, payload: { accountIds: [String(accounts[0]._id)], action: "resume" } })).statusCode, 200);
  await until(() => ScanJob.findById(blocked!._id).lean(), (job) => job?.status === "completed", "bulk-paused job resumes from its saved page");
  assert.equal((await ScanJob.findById(blocked!._id).lean())?.messages, 12);
  assert.equal(await ScanJob.countDocuments({ accountId: accounts[0]._id }), 1);
  streamAbort.abort(); await readerTask; await app.close();
  app = await buildApp(config, options); await app.ready();
  const afterRestart = (await app.inject({ url: "/api/notifications", cookies })).json();
  assert.equal(afterRestart.data.find((item: { id: string }) => item.id === keep.id)?.read, true);
  console.log("PASS: 120 durable alerts paginate without loss; read state is per viewer and survives restart; stale reads do not hide newer updates; bulk pause/resume preserves saved pages.");
} finally {
  release(); streamAbort.abort(); await readerTask?.catch(() => {}); await app?.close();
  if (mongoose.connection.readyState === 1) { assert.equal(mongoose.connection.name, database); assert.match(database, /^orbitsentry_fleet_[a-f0-9]{14}$/); await mongoose.connection.dropDatabase(); }
  await mongoose.disconnect();
}
