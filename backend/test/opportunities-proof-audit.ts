// Bounded live spot-check; credentials and full message bodies are never logged.
import mongoose from "mongoose";
import { loadConfig } from "../src/config.js";
import { connectOpportunityTestDb } from "./opportunities-test-db.js";
import { OpportunityForum, OpportunitySource, Account, Channel, Server } from "../src/models/domain.js";
import { decryptCredential } from "../src/credential-vault.js";
import { discordReader } from "../src/discord-reader.js";
import type { DiscordSession } from "../src/account-import.js";
import { classifyOpportunity, OPPORTUNITY_VERSION } from "../src/opportunity-rules.js";
import { messageSchema } from "../src/scan-engine.js";
const config = loadConfig();
const safe = (text: string) => text.replace(/https?:\/\/\S+/g, "[link]").replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "[email]").slice(0, 180);
try {
  await connectOpportunityTestDb(config, config.MONGODB_DB_NAME);
  console.log(JSON.stringify({ kinds: await OpportunityForum.aggregate([{ $group: { _id: { kind: "$kind", intent: "$intent" }, count: { $sum: 1 } } }]), coverage: await OpportunitySource.aggregate([{ $group: { _id: null, forums: { $sum: 1 }, complete: { $sum: { $cond: ["$initialComplete", 1, 0] } }, checks: { $sum: "$postsChecked" }, failed: { $sum: { $cond: [{ $gt: ["$error", ""] }, 1, 0] } } } }]) }));
  const rows = await OpportunityForum.find({ version: OPPORTUNITY_VERSION }).sort({ postedAt: -1 }).limit(6).lean();
  for (const row of rows) {
    const channel = await Channel.findById(row.channelId).select("providerChannelId").lean();
    const server = await Server.findById(row.serverId).lean(), actor = server && await Account.findById(server.accountId).select("+encryptedCredential").lean();
    if (!actor?.encryptedCredential || !config.ACCOUNT_ENCRYPTION_KEY) continue;
    try {
      const session = JSON.parse(decryptCredential(actor.encryptedCredential, config.ACCOUNT_ENCRYPTION_KEY)) as DiscordSession;
      const get = discordReader(session, async () => {}, 0);
      const page = await get(`/channels/${channel?.providerChannelId}/messages?around=${row.providerMessageId}&limit=1`) as unknown[];
      const raw = messageSchema.parse(page[0]);
      if (raw.id !== row.providerMessageId) throw new Error("Original not returned");
      const match = classifyOpportunity(raw.content, row.title ?? "", raw.embeds);
      console.log(JSON.stringify({ title: safe(row.title ?? ""), kind: match?.kind, intent: match?.intent, compensation: match?.compensation, evidence: match?.evidence.map(safe) }));
    } catch (error) { console.log(JSON.stringify({ title: safe(row.title ?? ""), unavailable: true, status: (error as { status?: number }).status, error: error instanceof Error ? error.name : "Unknown" })); }
  }
} finally { await mongoose.disconnect(); }
