// Read-only production audit. Only aggregate counts and duration are printed, never content or credentials.
import mongoose from "mongoose";
import { loadConfig } from "../src/config.js";
import { analyzeWorkspace, readableScope } from "../src/insights.js";
import { createWorkspaceSettings } from "../src/workspace-settings.js";
import { createMongoLookup } from "../src/mongo-lookup.js";
const config = loadConfig(); const started = Date.now();
try {
  console.log(JSON.stringify({ phase: "connecting" }));
  await mongoose.connect(config.MONGODB_URI, { dbName: config.MONGODB_DB_NAME, autoCreate: false, autoIndex: false, maxPoolSize: 3, serverSelectionTimeoutMS: 15000, monitorCommands: true, ...(config.MONGODB_DNS_FALLBACK ? { lookup: createMongoLookup() } : {}) });
  mongoose.connection.getClient().on("commandSucceeded", event => { if (["find", "distinct", "aggregate"].includes(event.commandName)) console.log(JSON.stringify({ command: event.commandName, milliseconds: Math.round(event.duration) })); });
  console.log(JSON.stringify({ phase: "loading-preferences", milliseconds: Date.now() - started }));
  const { value } = await createWorkspaceSettings(config).get();
  console.log(JSON.stringify({ phase: "loading-channel-scope", milliseconds: Date.now() - started }));
  const scope = await readableScope({}, true);
  console.log(JSON.stringify({ phase: "reading-messages", channels: scope.channels.length, milliseconds: Date.now() - started }));
  const report = await analyzeWorkspace({ hours: 24, threshold: value.userThreshold, includeKeywords: value.includeKeywords, excludeKeywords: value.excludeKeywords, onProgress: messages => console.log(JSON.stringify({ messagesProcessed: messages, milliseconds: Date.now() - started })) }, scope);
  console.log(JSON.stringify({ milliseconds: Date.now() - started, metrics: report.analytics.kpis, reviewSignals: report.cases.length, recommendations: report.recommendations.length }));
  if (process.argv.includes("--warm")) {
    const warmStarted = Date.now();
    const warm = await analyzeWorkspace({ hours: 24, threshold: value.userThreshold, includeKeywords: value.includeKeywords, excludeKeywords: value.excludeKeywords });
    console.log(JSON.stringify({ warmMilliseconds: Date.now() - warmStarted, messages: warm.analytics.kpis[0].value }));
  }
} catch (error) { console.error(JSON.stringify({ error: error instanceof Error ? error.name : "Read-only report audit failed", code: (error as { code?: number }).code })); process.exitCode = 1; }
finally { await mongoose.disconnect(); }
