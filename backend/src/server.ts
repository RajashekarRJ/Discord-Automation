import { Redis } from "ioredis";
import mongoose from "mongoose";
import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { MemorySessionStore, RedisSessionStore } from "./sessions.js";
import { mongoUsers } from "./users.js";
import { Account, Server, Channel, ScanJob, IndexedMessage, ScanNotification, NotificationReceipt, UserProfileNote, Draft, SignalReview, OpportunityForum, OpportunitySource, OpportunityOriginal } from "./models/domain.js";
import { WorkspacePreference } from "./workspace-settings.js";
import { ensureMessageRetentionIndex, pruneExpiredMessages } from "./message-retention.js";
import { initializeDatabase } from "./database-startup.js";
import { setTimeout as sleep } from "node:timers/promises";
import { createMongoLookup } from "./mongo-lookup.js";

const config = loadConfig();
const lookup = config.MONGODB_DNS_FALLBACK ? createMongoLookup() : undefined;
await initializeDatabase(async () => {
  await mongoose.connect(config.MONGODB_URI, { dbName: config.MONGODB_DB_NAME, autoIndex: false, maxPoolSize: 10, serverSelectionTimeoutMS: 15000, connectTimeoutMS: 10000, ...(lookup ? { lookup } : {}) });
  // Migrate the TTL before creating schema indexes with the new expiration interval.
  await ensureMessageRetentionIndex();
  await Promise.all([Account.createIndexes(), Server.createIndexes(), Channel.createIndexes(), ScanJob.createIndexes(), IndexedMessage.createIndexes(), ScanNotification.createIndexes(), NotificationReceipt.createIndexes(), UserProfileNote.createIndexes(), Draft.createIndexes(), OpportunityForum.createIndexes(), OpportunitySource.createIndexes(), OpportunityOriginal.createIndexes(), SignalReview.createIndexes(), WorkspacePreference.createIndexes()]);
  await pruneExpiredMessages();
  await OpportunityOriginal.deleteMany({ expiresAt: { $lte: new Date() } });
}, { disconnect: () => mongoose.disconnect(), sleep, warn: seconds => console.warn(`MongoDB is temporarily unavailable. Retrying initialization in ${seconds}s.`) });

if (!config.REDIS_URL && config.NODE_ENV === "production") throw new Error("REDIS_URL is required in production.");
const redis = config.REDIS_URL ? new Redis(config.REDIS_URL) : undefined;
if (!redis) console.warn("REDIS_URL not set: using in-memory sessions and rate limits (cleared on restart).");

const app = await buildApp(config, { users: mongoUsers, sessions: redis ? new RedisSessionStore(redis) : new MemorySessionStore(), redis });
await app.listen({ port: config.PORT, host: "0.0.0.0" });

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, async () => {
    await app.close();
    redis?.disconnect();
    await mongoose.disconnect();
    process.exit(0);
  });
}
