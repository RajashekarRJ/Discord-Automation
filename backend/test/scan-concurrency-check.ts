// A blocked account must not block a different account; all data and Discord reads are synthetic.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import mongoose from "mongoose";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { cookieName } from "../src/cookies.js";
import { Account, Channel, IndexedMessage, ScanJob, Server } from "../src/models/domain.js";
import { MemorySessionStore } from "../src/sessions.js";
import { afterSnowflake } from "../src/scan-window.js";

const database = `orbitsentry_workers_${randomUUID().replaceAll("-", "").slice(0, 14)}`;
const config = loadConfig({ ...process.env, NODE_ENV: "test", ACCOUNT_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  SCAN_ACCOUNT_CONCURRENCY: "2", SCAN_AUTO_ENABLED: "true", SCAN_INTERVAL_SECONDS: "300", SCAN_SLICE_SECONDS: "1" });
let blockedMetadataReads = 0;
let entered = false;
let release = () => {};
const gate = new Promise<void>((resolve) => { release = resolve; });
const timestamp = new Date(Date.now() - 1000).toISOString();
const message = { id: (BigInt(afterSnowflake(new Date(timestamp))) + 1n).toString(), timestamp, content: "Synthetic concurrent message", author: { username: "test" } };
let app: Awaited<ReturnType<typeof buildApp>> | undefined;
async function until<T>(read: () => Promise<T>, done: (result: T) => boolean) {
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) { const result = await read(); if (done(result)) return result; await sleep(100); }
  throw new Error("Timed out waiting for independent account progress.");
}
try {
  await mongoose.connect(config.MONGODB_URI, { dbName: database, serverSelectionTimeoutMS: 15000 });
  await Promise.all([Account.init(), Server.init(), Channel.init(), ScanJob.init(), IndexedMessage.init()]);
  const sessions = new MemorySessionStore();
  app = await buildApp(config, { sessions, enableScanWorker: true,
    users: { findByLoginId: async () => null, findById: async () => ({ id: "admin", loginId: "test", passwordHash: "unused" }) },
    verifySession: async (session) => ({ id: session.authorization === "blocked-fixture" ? "123456789012345678" : "123456789012345679", username: session.authorization!, avatar: null }),
    scanReader: (session, checkpoint) => async (path) => {
      await checkpoint();
      const blocked = session.authorization === "blocked-fixture";
      if (path.includes("/users/")) return [{ id: blocked ? "10001" : "10002", name: "Synthetic server" }];
      if (path.endsWith("/threads/active")) return { threads: [] };
      if (path.includes("/guilds/")) { if (blocked) { blockedMetadataReads++; await sleep(1200); } return [{ id: blocked ? "20001" : "20002", type: 0, name: "general", last_message_id: message.id }]; }
      if (blocked) { entered = true; await gate; }
      await checkpoint();
      return [message];
    },
  });
  await app.ready();
  const cookies = { [cookieName(config)]: await sessions.create({ userId: "admin", remember: false }, 300) };
  const post = (url: string, payload?: object) => app!.inject({ method: "POST", url, cookies, ...(payload ? { payload } : {}) });
  const first = await post("/api/accounts/import", { cookieData: '{"token":"blocked-fixture"}' });
  assert.equal(first.statusCode, 201);
  const blockedId = first.json().data.id;
  await until(async () => entered, Boolean);
  const second = await post("/api/accounts/import", { cookieData: '{"token":"fast-fixture"}' });
  assert.equal(second.statusCode, 201);
  const fastId = second.json().data.id;
  const finished = await until(() => ScanJob.findOne({ accountId: fastId }).lean(), (job) => job?.status === "completed");
  assert.equal(finished?.messages, 1);
  assert.equal((await ScanJob.findOne({ accountId: blockedId }).lean())?.status, "processing");
  assert.equal(await IndexedMessage.countDocuments(), 1);
  assert.equal(await ScanJob.countDocuments({ accountId: blockedId, active: true }), 1);
  assert.equal(blockedMetadataReads, 1, "A metadata response exceeding the slice time must be committed, not fetched repeatedly.");
  console.log("PASS: the second account completes while the first is blocked; each account has only one active job.");
  assert.equal((await post(`/api/accounts/${blockedId}/disconnect`)).statusCode, 200);
  assert.equal(await Account.countDocuments({ _id: blockedId }), 0);
  const remainingServers = await Server.find({ accountId: fastId }).select("_id").lean();
  assert.equal(await Channel.countDocuments({ serverId: { $nin: remainingServers.map((server) => server._id) } }), 0);
  assert.equal(await IndexedMessage.countDocuments(), 1);
  release();
  console.log("PASS: disconnect aborts and drains only the blocked account; the other account's saved data remains.");
} finally {
  release();
  await app?.close();
  if (mongoose.connection.readyState === 1) {
    assert.equal(mongoose.connection.name, database);
    assert.match(database, /^orbitsentry_workers_[a-f0-9]{14}$/);
    await mongoose.connection.dropDatabase();
  }
  await mongoose.disconnect();
}
