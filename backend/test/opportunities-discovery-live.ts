// Read-only Discord discovery, durable metadata writes; no chat messages or friend actions.
import mongoose from "mongoose";
import { loadConfig } from "../src/config.js";
import { createMongoLookup } from "../src/mongo-lookup.js";
import { createForumPosts } from "../src/forum-posts.js";
import { createOpportunityDiscovery } from "../src/opportunity-discovery.js";
import { Account, OpportunityForum, OpportunitySource } from "../src/models/domain.js";
import { setTimeout as sleep } from "node:timers/promises";
import { loadOpportunities, opportunityQuery } from "../src/opportunities.js";
const config = loadConfig();
let forums: ReturnType<typeof createForumPosts> | undefined, discovery: ReturnType<typeof createOpportunityDiscovery> | undefined;
try {
  await mongoose.connect(config.MONGODB_URI, { dbName: config.MONGODB_DB_NAME, autoCreate: false, autoIndex: false, maxPoolSize: 5, serverSelectionTimeoutMS: 15000, ...(config.MONGODB_DNS_FALLBACK ? { lookup: createMongoLookup() } : {}) });
  console.log(JSON.stringify({ accounts: await Account.find({ removing: { $ne: true } }).select("alias status encryptedCredential").lean().then(rows => rows.map(row => ({ name: row.alias, status: row.status, hasSession: !!row.encryptedCredential }))) }));
  await Promise.all([OpportunityForum.createIndexes(), OpportunitySource.createIndexes()]);
  forums = createForumPosts(config.ACCOUNT_ENCRYPTION_KEY); discovery = createOpportunityDiscovery(forums);
  discovery.ensure(true);
  for (let round = 0; round < 12; round++) {
    await sleep(10000);
    const state = await discovery.status();
    console.log(JSON.stringify(state));
    if (state.complete || !state.running && state.failedForums === state.forumsTotal && state.forumsTotal > 0) break;
  }
  const page = await loadOpportunities(opportunityQuery.parse({ limit: 50 }));
  console.log(JSON.stringify({ matches: page.data.length, hasMore: page.pagination.hasMore, paid: page.data.filter(row => row.kind === "paid-project").length, ventures: page.data.filter(row => row.kind === "revenue-project").length }));
} catch (error) { console.error(JSON.stringify({ error: error instanceof Error ? error.name : "Discovery failed" })); process.exitCode = 1; }
finally { await forums?.close(); await discovery?.close(); await mongoose.disconnect(); }
