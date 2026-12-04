// Explicit read-only audit for the reported forum post. No message bodies or credentials are printed.
import mongoose from "mongoose";
import { loadConfig } from "../src/config.js";
import assert from "node:assert/strict";
import type { LightMyRequestResponse } from "fastify";
import { Account, Channel, IndexedMessage, Server } from "../src/models/domain.js";
import { decryptCredential } from "../src/credential-vault.js";
import type { DiscordSession } from "../src/account-import.js";
import { discordReader, DiscordReadError } from "../src/discord-reader.js";
import { createMongoLookup } from "../src/mongo-lookup.js";
import { afterSnowflake, scanWindow, snowflakeTime } from "../src/scan-window.js";
import { buildApp } from "../src/app.js";
import { MemorySessionStore } from "../src/sessions.js";
import { cookieName } from "../src/cookies.js";
const config = loadConfig();
let app: Awaited<ReturnType<typeof buildApp>> | undefined;
try {
  await mongoose.connect(config.MONGODB_URI, { dbName: config.MONGODB_DB_NAME, autoCreate: false, autoIndex: false, maxPoolSize: 3, serverSelectionTimeoutMS: 15000, ...(config.MONGODB_DNS_FALLBACK ? { lookup: createMongoLookup() } : {}) });
  const posts = await Channel.find({ name: /Looking for someone who can code me a discord bot/i, channelType: 11, present: { $ne: false } }).lean();
  console.log(JSON.stringify({ postsFound: posts.length, now: new Date().toISOString(), cutoff: scanWindow().since.toISOString() }));
  const sessions = new MemorySessionStore();
  app = await buildApp({ ...config, NODE_ENV: "test" }, { sessions, enableScanWorker: false, enableChannelHistory: true,
    users: { findByLoginId: async () => null, findById: async id => id === "readonly-audit" ? { id, loginId: id, passwordHash: "unused" } : null } });
  const cookies = { [cookieName(config)]: await sessions.create({ userId: "readonly-audit", remember: false }, 300) };
  for (const post of posts.slice(0, 1)) {
    const server = await Server.findOne({ _id: post.serverId, active: true }).lean(); if (!server) continue;
    const actor = await Account.findById(server.accountId).select("+encryptedCredential").lean(); if (!actor?.encryptedCredential || !config.ACCOUNT_ENCRYPTION_KEY) continue;
    console.log(JSON.stringify({ server: server.name, postId: String(post._id), providerId: post.providerChannelId, parentId: post.parentProviderChannelId, archived: post.threadArchived, messageCount: post.threadMessageCount, latestKnownAt: post.providerLastMessageId ? new Date(snowflakeTime(post.providerLastMessageId)).toISOString() : undefined, restricted: post.restricted }));
    const session = JSON.parse(decryptCredential(actor.encryptedCredential, config.ACCOUNT_ENCRYPTION_KEY)) as DiscordSession;
    let serverDate: string | null = null;
    const get = discordReader(session, async () => {}, 0, async (url, init) => { const response = await fetch(url, init); serverDate = response.headers.get("date"); return response; });
    for (const mode of ["bounded"] as const) {
      try {
        const until = new Date().toISOString();
        const upper = (BigInt(afterSnowflake(new Date(Date.parse(until) + 1))) + 1n).toString();
        const raw = await get(`/channels/${post.providerChannelId}/messages?limit=10${mode === "bounded" ? `&before=${upper}` : ""}`) as { id: string; timestamp: string }[];
        const dates = raw.map(message => Date.parse(message.timestamp));
        console.log(JSON.stringify({ mode, count: raw.length, recent: dates.filter(at => at >= scanWindow().since.getTime()).length, oldest: dates.length ? new Date(Math.min(...dates)).toISOString() : null, newest: dates.length ? new Date(Math.max(...dates)).toISOString() : null, serverDate }));
        // Freeze the cutoff and scope to this post's globally unique provider IDs. Unrelated messages
        // naturally age out while the audit runs; a moving database-wide count would be a false failure.
        const expiredQuery = { providerMessageId: { $in: raw.map(message => message.id) }, sentAt: { $lt: new Date(Date.parse(until) - 86400000) } };
        const before = await IndexedMessage.countDocuments(expiredQuery);
        const response: LightMyRequestResponse = await app.inject({ url: `/api/channels/${post._id}/messages?source=discord&limit=100&until=${encodeURIComponent(until)}`, cookies });
        console.log(JSON.stringify({ endpointStatus: response.statusCode, ...(response.statusCode !== 200 ? { error: response.json().error } : { count: response.json().data?.length }) }));
        assert.equal(response.statusCode, 200, "Reported forum conversation must load successfully.");
        const page = response.json();
        assert.equal(page.source, "discord");
        assert.deepEqual(new Set(page.data.map((message: { providerMessageId: string }) => message.providerMessageId)), new Set(raw.map(message => message.id)));
        if (raw.length > 3) {
          const ordered = [...raw].sort((a, b) => BigInt(a.id) < BigInt(b.id) ? -1 : 1);
          const next: LightMyRequestResponse = await app.inject({ url: `/api/channels/${post._id}/messages?source=discord&limit=2&after=${encodeURIComponent(`${Date.parse(ordered[0].timestamp)}:${ordered[0].id}`)}&until=${encodeURIComponent(until)}`, cookies });
          assert.equal(next.statusCode, 200);
          assert.deepEqual(next.json().data.map((message: { providerMessageId: string }) => message.providerMessageId), ordered.slice(1, 3).map(message => message.id), "Discord catch-up must return adjacent messages, rather than skip to the latest page.");
          console.log(JSON.stringify({ liveCatchupOrderVerified: true, adjacentMessages: next.json().data.length }));
        }
        const after = await IndexedMessage.countDocuments(expiredQuery);
        assert.ok(after <= before, "Viewing old Discord messages must not save them to MongoDB.");
        console.log(JSON.stringify({ fixedEndpointStatus: response.statusCode, messagesLoaded: page.data.length, matchesDiscord: true, newExpiredMessagesStored: Math.max(0, after - before), hasMore: page.pagination.hasMore }));
      } catch (error) { console.log(JSON.stringify({ mode, status: error instanceof DiscordReadError ? error.status : "failed", errorType: error instanceof Error ? error.name : "unknown" })); process.exitCode = 1; }
    }
  }
} catch (error) { console.error(JSON.stringify({ error: error instanceof Error ? error.name : "audit failed" })); process.exitCode = 1; }
finally { await app?.close(); await mongoose.disconnect(); }
