// Read-only inspection of Discord forum response structure, with bounded redacted examples.
import mongoose from "mongoose";
import { loadConfig } from "../src/config.js";
import { createMongoLookup } from "../src/mongo-lookup.js";
import { Account, Channel, Server } from "../src/models/domain.js";
import { decryptCredential } from "../src/credential-vault.js";
import type { DiscordSession } from "../src/account-import.js";
import { discordReader, DiscordReadError } from "../src/discord-reader.js";
const config = loadConfig();
let phase = "connect";
const safe = (text: string) => text.replace(/https?:\/\/\S+/gi, "[link]").replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "[email]").slice(0, 650);
try {
  await mongoose.connect(config.MONGODB_URI, { dbName: config.MONGODB_DB_NAME, autoCreate: false, autoIndex: false, maxPoolSize: 2, serverSelectionTimeoutMS: 15000, ...(config.MONGODB_DNS_FALLBACK ? { lookup: createMongoLookup() } : {}) });
  phase = "catalog";
  const target = await Channel.findOne({ providerChannelId: "1564369182999580802", present: { $ne: false }, restricted: { $ne: true } }).lean();
  let parent = target?.parentProviderChannelId ? await Channel.findOne({ serverId: target.serverId, providerChannelId: target.parentProviderChannelId, channelType: { $in: [15, 16] }, restricted: { $ne: true } }).lean() : null;
  parent ??= await Channel.findOne({ name: /job|market|project|freelanc/i, channelType: { $in: [15, 16] }, present: { $ne: false }, restricted: { $ne: true } }).lean();
  if (!parent) throw new Error("Reported forum unavailable");
  const server = await Server.findOne({ _id: parent.serverId, active: true }).lean();
  const actor = server && await Account.findById(server.accountId).select("+encryptedCredential").lean();
  if (!actor?.encryptedCredential || !config.ACCOUNT_ENCRYPTION_KEY) throw new Error("No readable account");
  phase = "decrypt";
  const session = JSON.parse(decryptCredential(actor.encryptedCredential, config.ACCOUNT_ENCRYPTION_KEY)) as DiscordSession;
  const get = discordReader(session, async () => {}, 300);
  phase = "discord-search";
  const raw = await get(`/channels/${parent.providerChannelId}/threads/search?sort_by=last_message_time&sort_order=desc&limit=25&offset=0`) as Record<string, unknown>;
  console.log(JSON.stringify({ keys: Object.keys(raw), forumId: parent.providerChannelId, forumTitle: parent.name, threads: Array.isArray(raw.threads) ? raw.threads.length : 0 }));
  for (const [key, value] of Object.entries(raw)) if (key !== "threads") console.log(JSON.stringify({ key, type: Array.isArray(value) ? "array" : typeof value, length: Array.isArray(value) ? value.length : undefined, sampleKeys: Array.isArray(value) && value[0] && typeof value[0] === "object" ? Object.keys(value[0]) : undefined }));
  const starters = raw.first_messages as { id: string; channel_id: string; content: string; timestamp: string; embeds?: unknown[] }[] | undefined;
  console.log(JSON.stringify({ titles: (raw.threads as { id: string; name: string }[] | undefined)?.slice(0, 8).map(post => ({ id: post.id, title: safe(post.name) })), starters: starters?.slice(0, 8).map(message => ({ id: message.id, channelId: message.channel_id, date: message.timestamp, text: safe(message.content ?? ""), embedded: message.embeds?.length ?? 0 })) }));
} catch (error) { console.error(JSON.stringify({ phase, error: error instanceof Error ? error.name : "audit failed", ...(error instanceof DiscordReadError ? { status: error.status, reason: error.message } : error instanceof Error && /^(Reported forum|No readable)/.test(error.message) ? { reason: error.message } : {}) })); process.exitCode = 1; }
finally { await mongoose.disconnect(); }
