// Local, read-only relevance audit. Never prints credentials, authors, or unredacted links/contact details.
import mongoose from "mongoose";
import { loadConfig } from "../src/config.js";
import { createMongoLookup } from "../src/mongo-lookup.js";
import { IndexedMessage, Channel } from "../src/models/domain.js";
import { readableScope } from "../src/insights.js";
import { scanWindow } from "../src/scan-window.js";
import { classifyOpportunity } from "../src/opportunity-rules.js";
import { loadOpportunities, opportunityQuery } from "../src/opportunities.js";
const config = loadConfig();
const broad = /\b(paid|payment|paying|budget|salary|compensation|freelanc\w*|hiring|jobs?|profits?|revenue|moneti[sz]\w*|earn|income|partners?|bounty|commission|contract|gigs?|projects?)\b|[$€£¥₹]\s*\d/i;
const safe = (text: string) => text.replace(/https?:\/\/\S+/gi, "[link]").replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "[email]").replace(/\b(?:mfa\.[\w-]+|[\w-]{20,}\.[\w-]{5,}\.[\w-]{15,})\b/g, "[credential]").slice(0, 850);
try {
  await mongoose.connect(config.MONGODB_URI, { dbName: config.MONGODB_DB_NAME, autoCreate: false, autoIndex: false, maxPoolSize: 3, serverSelectionTimeoutMS: 15000, ...(config.MONGODB_DNS_FALLBACK ? { lookup: createMongoLookup() } : {}) });
  const scope = await readableScope({}, true), window = scanWindow();
  const filter = { channelId: { $in: scope.channels.map(channel => channel._id) }, sentAt: { $gte: window.since, $lte: window.until } };
  const counts = await IndexedMessage.aggregate([{ $match: filter }, { $group: { _id: null, total: { $sum: 1 }, emptyBody: { $sum: { $cond: [{ $eq: [{ $ifNull: ["$text", ""] }, ""] }, 1, 0] } }, embedded: { $sum: { $cond: [{ $gt: [{ $size: { $ifNull: ["$embeds", []] } }, 0] }, 1, 0] } } } }]);
  console.log(JSON.stringify({ counts: counts[0], indexedReadableChannels: scope.channels.length }));
  const page = await loadOpportunities(opportunityQuery.parse({ limit: 10 }));
  console.log(JSON.stringify({ currentResults: page.data.map(row => ({ id: row.id, kind: row.kind, title: safe(row.title), text: safe(row.message.text), reasons: row.reasons })) }));
  const rows = await IndexedMessage.find({ ...filter, $or: [{ text: broad }, { "embeds.title": broad }, { "embeds.description": broad }, { "embeds.fields.value": broad }] }).sort({ sentAt: -1 }).limit(500).select("channelId text embeds providerMessageId").lean();
  const seen = new Set<string>(); let shown = 0, embedShown = 0;
  for (const row of rows) {
    if (seen.has(row.providerMessageId)) continue; seen.add(row.providerMessageId);
    const channel = scope.channelById.get(String(row.channelId));
    const embedded = (row.embeds ?? []).flatMap(embed => [embed.title, embed.description, ...(embed.fields ?? []).flatMap(field => [field.name, field.value])]).filter(Boolean).join("\n");
    const title = channel && [11, 12].includes(channel.channelType ?? -1) ? channel.name : "";
    if (embedded && embedShown++ < 8) console.log(JSON.stringify({ embeddedCandidate: row.providerMessageId, body: safe(row.text ?? ""), embed: safe(embedded), oldMatch: !!classifyOpportunity(row.text ?? "", title) }));
    if (!classifyOpportunity(row.text ?? "", title) && shown++ < 18) console.log(JSON.stringify({ missedCandidate: row.providerMessageId, title: safe(title), text: safe(`${row.text ?? ""}\n${embedded}`) }));
  }
  const forums = await Channel.countDocuments({ serverId: { $in: scope.servers.map(server => server._id) }, channelType: { $in: [15, 16] }, present: { $ne: false }, restricted: { $ne: true } });
  console.log(JSON.stringify({ accessibleForums: forums, sampledUniqueCandidates: seen.size }));
} catch (error) { console.error(JSON.stringify({ error: error instanceof Error ? error.name : "audit failed" })); process.exitCode = 1; }
finally { await mongoose.disconnect(); }
