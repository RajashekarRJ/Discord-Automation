import mongoose from "mongoose";
import { setTimeout as sleep } from "node:timers/promises";
import type { Config } from "../src/config.js";
import { createMongoLookup } from "../src/mongo-lookup.js";

/** Bounded retries for intermittent Atlas handshake/DNS failures; normal TLS verification stays enabled. */
export async function connectOpportunityTestDb(config: Config, database: string) {
  for (let attempt = 0; ; attempt++) {
    try {
      await mongoose.connect(config.MONGODB_URI, { dbName: database, autoCreate: false, autoIndex: false, maxPoolSize: 3, serverSelectionTimeoutMS: 15000, connectTimeoutMS: 10000, ...(config.MONGODB_DNS_FALLBACK ? { lookup: createMongoLookup() } : {}) });
      return;
    } catch (error) {
      await mongoose.disconnect();
      if (attempt >= 2) throw error;
      console.log("Retrying a temporary MongoDB connection failure.");
      await sleep(2000);
    }
  }
}
