// Explicit workspace reset. Stop this project's API worker before running.
// Administrator identities, drafts, and environment configuration are preserved.
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { loadConfig } from "../config.js";
import { mongoAccounts } from "../account-store.js";
import { Account, Channel, Draft, IndexedMessage, ScanJob, Server, SuspiciousAccount } from "../models/domain.js";
import { User } from "../models/user.js";

if (!process.argv.includes("--all")) throw new Error("Pass --all to remove every saved Discord account from this workspace.");
const config = loadConfig();
try {
  await mongoose.connect(config.MONGODB_URI, { dbName: config.MONGODB_DB_NAME, serverSelectionTimeoutMS: 15000 });
  assert.equal(mongoose.connection.name, config.MONGODB_DB_NAME);
  const admins = await User.countDocuments();
  const drafts = await Draft.countDocuments();
  const result = await mongoAccounts.clearAll();
  assert.equal(await Account.countDocuments(), 0);
  // Finish any orphaned indexing data left by an earlier interrupted scan/removal.
  const orphanServers = await Server.find().select("_id").lean();
  await SuspiciousAccount.deleteMany({ serverId: { $in: orphanServers.map((server) => server._id) } });
  await IndexedMessage.deleteMany({});
  await Channel.deleteMany({});
  await Server.deleteMany({});
  await ScanJob.deleteMany({});
  assert.equal(await User.countDocuments(), admins);
  assert.equal(await Draft.countDocuments(), drafts);
  const remaining = {
    accounts: await Account.countDocuments(), servers: await Server.countDocuments(),
    channels: await Channel.countDocuments(), messages: await IndexedMessage.countDocuments(), scanJobs: await ScanJob.countDocuments(),
  };
  assert.ok(Object.values(remaining).every((count) => count === 0));
  console.log(JSON.stringify({ removedAccounts: result.removed, remaining, administratorsPreserved: admins, draftsPreserved: drafts }));
} finally { await mongoose.disconnect(); }
