// Explicit read-only diagnosis. Never prints tokens, cookies, authors, or message contents.
import mongoose from "mongoose";
import { loadConfig } from "../src/config.js";
import { Account, Channel, Server } from "../src/models/domain.js";
import { decryptCredential } from "../src/credential-vault.js";
import { discordReader, DiscordReadError } from "../src/discord-reader.js";
import type { DiscordSession } from "../src/account-import.js";
import { createForumPosts } from "../src/forum-posts.js";
import { createChannelHistory } from "../src/channel-history.js";
import { loadMessagePage } from "../src/message-pages.js";
import assert from "node:assert/strict";

const config = loadConfig();
const posts = createForumPosts(config.ACCOUNT_ENCRYPTION_KEY);
const history = createChannelHistory(config.ACCOUNT_ENCRYPTION_KEY);
try {
  await mongoose.connect(config.MONGODB_URI, { dbName: config.MONGODB_DB_NAME, autoCreate: false, autoIndex: false, maxPoolSize: 3, serverSelectionTimeoutMS: 15000 });
  const servers = await Server.find({ active: true }).select("_id accountId providerGuildId name").lean();
  const parents = await Channel.find({ serverId: { $in: servers.map(server => server._id) }, channelType: { $in: [15, 16] }, restricted: { $ne: true }, present: { $ne: false } }).sort({ providerLastMessageId: -1 }).limit(3).lean();
  console.log(JSON.stringify({ forumsFound: parents.length }));
  for (const parent of parents.slice(0, 2)) {
    const server = servers.find(server => String(server._id) === String(parent.serverId))!;
    const actor = await Account.findById(server.accountId).select("+encryptedCredential").lean();
    if (!actor?.encryptedCredential || !config.ACCOUNT_ENCRYPTION_KEY) continue;
    const get = discordReader(JSON.parse(decryptCredential(actor.encryptedCredential, config.ACCOUNT_ENCRYPTION_KEY)) as DiscordSession, async () => {}, 0);
    console.log(JSON.stringify({ server: server.name, forum: parent.name, forumId: String(parent._id) }));
    if (process.argv.includes("--verify")) {
      const page = await posts.list(String(parent._id), { offset: 0, limit: 3, q: "" });
      assert.ok(page.data.length);
      console.log(JSON.stringify({ postsLoaded: page.data.length, archivedPosts: page.data.filter(post => post.archived).length, hasMore: page.pagination.hasMore }));
      const recent = page.data.find(post => post.lastMessageAt && Date.parse(post.lastMessageAt) >= Date.now() - 86400000);
      if (recent) {
        const source = await Channel.findById(recent.id).select("_id serverId").lean();
        assert.ok(source);
        const sourceServer = await Server.findById(source.serverId).select("accountId").lean();
        assert.ok(sourceServer);
        const sync = await history.refresh({ providerChannelId: recent.providerChannelId!, sources: [{ ...source, accountId: sourceServer.accountId }], accountIds: [sourceServer.accountId], limit: 3 });
        const messages = await loadMessagePage([source._id], { limit: 3 });
        console.log(JSON.stringify({ postMessagesLoaded: messages.messages.length, checked: sync.checked, error: sync.error }));
        assert.ok(messages.messages.length, "An accessible recent forum post must load its messages.");
      }
      continue;
    }
    for (const path of [`/channels/${parent.providerChannelId}/threads/search?sort_by=last_message_time&sort_order=desc&limit=3&offset=0`]) {
      try {
        const result = await get(path) as { threads?: { parent_id?: string }[]; parent_id?: string; type?: number; has_more?: boolean };
        console.log(JSON.stringify({ endpoint: "forum-search", threads: result.threads?.length, matchingParent: result.threads?.filter(thread => thread.parent_id === parent.providerChannelId).length, hasMore: result.has_more }));
      } catch (error) { console.log(JSON.stringify({ endpoint: "forum-search", status: error instanceof DiscordReadError ? error.status : "failed" })); }
    }
  }
} catch (error) {
  console.error(JSON.stringify({ error: error instanceof mongoose.Error.MongooseServerSelectionError ? "MongoDB connection unavailable" : error instanceof Error ? error.message : "Forum verification failed" }));
  process.exitCode = 1;
} finally { await posts.close(); await history.close(); await mongoose.disconnect(); }
