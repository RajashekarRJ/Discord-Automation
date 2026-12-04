// Idempotent metadata indexes. No message, account, credential, or review records are changed.
import mongoose from "mongoose";
import { loadConfig } from "../config.js";
import { Channel, IndexedMessage } from "../models/domain.js";
import { createMongoLookup } from "../mongo-lookup.js";
const config = loadConfig();
try {
  await mongoose.connect(config.MONGODB_URI, { dbName: config.MONGODB_DB_NAME, autoCreate: false, autoIndex: false, maxPoolSize: 3, serverSelectionTimeoutMS: 15000, ...(config.MONGODB_DNS_FALLBACK ? { lookup: createMongoLookup() } : {}) });
  await Channel.collection.createIndex({ serverId: 1, channelType: 1, restricted: 1, present: 1, providerChannelId: 1 });
  await IndexedMessage.collection.createIndex({ sentAt: 1, channelId: 1 });
  console.log("Workspace metadata indexes are ready.");
} finally { await mongoose.disconnect(); }
