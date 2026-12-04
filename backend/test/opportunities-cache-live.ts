// Read-only cache/latency audit. No message contents, credentials, or Discord requests are logged/sent.
import mongoose from "mongoose";
import assert from "node:assert/strict";
import { loadConfig } from "../src/config.js";
import { connectOpportunityTestDb } from "./opportunities-test-db.js";
import { OpportunityOriginal, OpportunitySource } from "../src/models/domain.js";
import { loadOpportunities, opportunityQuery } from "../src/opportunities.js";
import { cachedOriginal } from "../src/opportunity-originals.js";
const config = loadConfig();
try {
  await connectOpportunityTestDb(config, config.MONGODB_DB_NAME);
  const started = performance.now();
  const page = await loadOpportunities(opportunityQuery.parse({ limit: 25 }));
  const feedMs = Math.round(performance.now() - started);
  const cached = page.data.filter(row => row.contentCached);
  assert.ok(cached.every(row => Date.parse(row.contentExpiresAt!) > Date.now()));
  const sample = cached[0]; let cacheLookupMs: number | undefined;
  if (sample) {
    const lookupStarted = performance.now();
    const saved = await cachedOriginal(sample.message.providerMessageId);
    assert.equal(saved?.message.text, sample.message.text);
    cacheLookupMs = Math.round(performance.now() - lookupStarted);
  }
  console.log(JSON.stringify({ results: page.data.length, preloadedBodies: cached.length, savedOriginals: await OpportunityOriginal.countDocuments({ expiresAt: { $gt: new Date() } }), feedMs, cacheLookupMs, responseBytes: Buffer.byteLength(JSON.stringify(page)), discordRequests: 0,
    discoveryErrors: await OpportunitySource.aggregate([{ $match: { error: { $ne: "" } } }, { $group: { _id: "$error", count: { $sum: 1 } } }]) }));
} catch (error) { console.error(JSON.stringify({ error: error instanceof Error ? error.name : "Cache audit failed" })); process.exitCode = 1; }
finally { await mongoose.disconnect(); }
