// Real MongoDB expiry check in a disposable database; no Discord or application data is used.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import mongoose from "mongoose";
import { loadConfig } from "../src/config.js";
import { IndexedMessage } from "../src/models/domain.js";
import { MESSAGE_RETENTION_SECONDS } from "../src/scan-window.js";
import { ensureMessageRetentionIndex, pruneExpiredMessages } from "../src/message-retention.js";

const database = `communeai_ttl_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
const config = loadConfig();
try {
  await mongoose.connect(config.MONGODB_URI, { dbName: database, serverSelectionTimeoutMS: 15000, autoIndex: false });
  // Exercise fresh installation and migration of the previous 15-day TTL in place.
  await ensureMessageRetentionIndex();
  await mongoose.connection.db!.command({ collMod: IndexedMessage.collection.name, index: { keyPattern: { sentAt: 1 }, expireAfterSeconds: 15 * 86400 } });
  await ensureMessageRetentionIndex();
  await ensureMessageRetentionIndex(); // Startup must also be idempotent.
  await IndexedMessage.createIndexes();
  const indexes = await IndexedMessage.collection.indexes();
  assert.ok(indexes.some((index) => index.key.sentAt === 1 && index.expireAfterSeconds === 86400));
  const now = new Date();
  const channelId = new mongoose.Types.ObjectId();
  await IndexedMessage.create([
    { channelId, providerMessageId: "10001", author: "test", text: "Old but just imported", sentAt: new Date(now.getTime() - 2 * 86400000) },
    { channelId, providerMessageId: "10002", author: "test", text: "Recent", sentAt: now },
    { channelId, providerMessageId: "10003", author: "test", text: "Expires during this check", sentAt: new Date(now.getTime() - MESSAGE_RETENTION_SECONDS * 1000 + 5000) },
  ]);
  await pruneExpiredMessages(now);
  assert.equal(await IndexedMessage.countDocuments({ providerMessageId: "10001" }), 0);
  assert.equal(await IndexedMessage.countDocuments({ providerMessageId: "10002" }), 1);
  assert.equal(await IndexedMessage.countDocuments({ providerMessageId: "10003" }), 1);
  // Observe the database's actual TTL monitor, with no app purge, scan, or read-route deletion.
  const deadline = Date.now() + 125000;
  while (await IndexedMessage.exists({ providerMessageId: "10003" })) {
    assert.ok(Date.now() < deadline, "MongoDB TTL monitor did not delete the expired fixture within 125 seconds.");
    await sleep(750);
  }
  assert.equal(await IndexedMessage.countDocuments({ providerMessageId: "10002" }), 1);
  console.log("PASS: 24-hour TTL creation and migration from 15 days, immediate startup cleanup, and real automatic deletion without any scan; recent messages retained.");
} finally {
  if (mongoose.connection.readyState === 1) {
    assert.equal(mongoose.connection.name, database);
    assert.match(database, /^communeai_ttl_[a-f0-9]{16}$/);
    await mongoose.connection.dropDatabase();
  }
  await mongoose.disconnect();
}
