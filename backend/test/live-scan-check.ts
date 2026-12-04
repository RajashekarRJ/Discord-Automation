// Explicit opt-in: queues one real account scan; prints counts only, never session data or content.
import { setTimeout as sleep } from "node:timers/promises";
import mongoose from "mongoose";
import { loadConfig } from "../src/config.js";
import { Account, ScanJob } from "../src/models/domain.js";
import { MongoScanService } from "../src/scan-service.js";

const alias = process.argv[2];
const statusOnly = process.argv.includes("--status");
if (!alias) throw new Error("Specify exactly one saved account name.");
const config = loadConfig();
try {
  await mongoose.connect(config.MONGODB_URI, { dbName: config.MONGODB_DB_NAME, serverSelectionTimeoutMS: 15000 });
  const accounts = await Account.find({ alias }).select("_id").lean();
  if (accounts.length !== 1) throw new Error("The account name must match exactly one saved account.");
  const service = new MongoScanService(config.ACCOUNT_ENCRYPTION_KEY);
  const latest = statusOnly ? await ScanJob.findOne({ accountId: accounts[0]._id }).sort({ createdAt: -1 }).lean() : null;
  const job = statusOnly ? latest && { id: String(latest._id), status: latest.status } : await service.enqueue(String(accounts[0]._id));
  if (!job) throw new Error("No scan jobs exist for this account.");
  if (!statusOnly && job.status === "paused") throw new Error("This account's job is paused. Resume it from the dashboard.");
  const deadline = Date.now() + 10 * 60 * 1000;
  let previous = "";
  while (Date.now() < deadline) {
    const saved = await ScanJob.findById(job.id).lean();
    if (!saved) throw new Error("Scan job not found.");
    const bucket = `${saved.status}:${Math.floor(saved.progress / 10)}`;
    if (bucket !== previous) {
      console.log(`${saved.status}: ${saved.progress}% (${saved.servers} servers, ${saved.channels} text channels, ${saved.messages} messages, ${saved.skipped} restricted resources)`);
      previous = bucket;
    }
    if (statusOnly) break;
    if (saved.status === "completed" || saved.status === "restricted") { console.log("PASS: live Discord scan finished and persisted its results."); break; }
    if (saved.status === "failed" || saved.status === "cancelled") throw new Error(saved.error ?? "The scan was cancelled.");
    if (Date.now() + 3000 >= deadline) throw new Error("The job is still running. Check its progress in the dashboard.");
    await sleep(3000);
  }
} finally { await mongoose.disconnect(); }
