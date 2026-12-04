// Read-only probe: prints field names and counts, never credentials or connection identities.
import mongoose from "mongoose";
import { loadConfig } from "../src/config.js";
import { Account, Channel, IndexedMessage, Server } from "../src/models/domain.js";
import { decryptCredential } from "../src/credential-vault.js";
import { scanWindow } from "../src/scan-window.js";
import { createMemberPresence } from "../src/member-presence.js";
const config = loadConfig();
try {
  await mongoose.connect(config.MONGODB_URI, { dbName: config.MONGODB_DB_NAME, autoIndex: false, serverSelectionTimeoutMS: 15000 });
  const author = await IndexedMessage.findOne({ authorUsername: "kaivenmercer_06836", sentAt: { $gte: scanWindow().since } }).select("authorId channelId").lean();
  if (!author?.authorId) throw new Error("The selected profile is not in retained history.");
  const channel = await Channel.findById(author.channelId).lean();
  const server = channel && await Server.findById(channel.serverId).lean();
  const account = server && await Account.findById(server.accountId).select("+encryptedCredential").lean();
  if (!server?.providerGuildId || !account?.encryptedCredential || !config.ACCOUNT_ENCRYPTION_KEY) throw new Error("No readable profile connection.");
  const session = JSON.parse(decryptCredential(account.encryptedCredential, config.ACCOUNT_ENCRYPTION_KEY));
  const response = await fetch(`https://discord.com/api/v10/users/${author.authorId}/profile?with_mutual_guilds=false&with_mutual_friends=false&guild_id=${server.providerGuildId}`, {
    headers: { Authorization: session.authorization, ...(session.cookie ? { Cookie: session.cookie } : {}) }, redirect: "error", signal: AbortSignal.timeout(10000),
  });
  const data = await response.json().catch(() => null);
  console.log(JSON.stringify({ status: response.status, keys: data && Object.keys(data), profileKeys: data?.user_profile && Object.keys(data.user_profile),
    connections: Array.isArray(data?.connected_accounts) ? data.connected_accounts.map((c: { type: string }) => c.type) : null,
    presenceKeys: data?.presence && Object.keys(data.presence) }));
  if (process.argv.includes("--presence")) {
    const presence = createMemberPresence(undefined, 8000);
    try { const result = await presence.get(String(account._id), session, author.authorId, server.providerGuildId); console.log(JSON.stringify({ presence: result.status, customStatusAvailable: !!result.customStatus })); }
    finally { presence.close(); }
  }
} finally { await mongoose.disconnect(); }
