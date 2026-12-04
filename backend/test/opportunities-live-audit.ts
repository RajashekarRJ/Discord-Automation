// Read-only live audit. Only result counts, dates, and timing are printed; no message bodies or credentials.
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { loadConfig } from "../src/config.js";
import { createMongoLookup } from "../src/mongo-lookup.js";
import { loadOpportunities, opportunityQuery } from "../src/opportunities.js";
const config = loadConfig(), started = Date.now();
try {
  await mongoose.connect(config.MONGODB_URI, { dbName: config.MONGODB_DB_NAME, autoCreate: false, autoIndex: false, maxPoolSize: 3, serverSelectionTimeoutMS: 15000, ...(config.MONGODB_DNS_FALLBACK ? { lookup: createMongoLookup() } : {}) });
  const page = await loadOpportunities(opportunityQuery.parse({ limit: 10 }));
  assert.equal(new Set(page.data.map(item => item.id)).size, page.data.length);
  assert.ok(page.data.every(item => item.source === "forum" || Date.parse(item.message.time) >= Date.parse(page.pagination.windowStartAt)));
  console.log(JSON.stringify({ results: page.data.length, paidProjects: page.data.filter(item => item.kind === "paid-project").length,
    revenueProjects: page.data.filter(item => item.kind === "revenue-project").length, hasMore: page.pagination.hasMore,
    windowStartAt: page.pagination.windowStartAt, elapsedMs: Date.now() - started }));
} catch (error) { console.error(JSON.stringify({ error: error instanceof Error ? error.name : "Live audit failed" })); process.exitCode = 1; }
finally { await mongoose.disconnect(); }
