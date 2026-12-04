import { Account, Channel, IndexedMessage, ScanJob, Server, SuspiciousAccount, ScanNotification, NotificationReceipt } from "./models/domain.js";
import type { DiscordIdentity, DiscordSession, VerifySession } from "./account-import.js";
import { decryptCredential } from "./credential-vault.js";
import { discordAvatarUrl } from "./discord-avatar.js";

export interface PublicAccount {
  id: string; alias: string; identifier: string;
  status: "online" | "idle" | "offline" | "error";
  servers: number; channels: number; lastSync: string;
  security: "secure" | "warning"; group: string; color: string; issue?: string;
  avatarUrl?: string;
  autoScanEnabled?: boolean; nextScanAt?: string; topologyMappedAt?: string; mappedChannels?: number;
}
export interface AccountStore {
  list(): Promise<PublicAccount[]>;
  save(identity: DiscordIdentity, encryptedCredential: string): Promise<PublicAccount>;
  disconnect(id: string, stopScans?: (id: string) => Promise<void>): Promise<{ id: string; removed: true } | null>;
  clearAll(stopScans?: (id: string) => Promise<void>): Promise<{ removed: number }>;
  close?(): Promise<void>;
}

function publicAccount(account: {
  _id: unknown; alias: string; identifier: string; status?: string | null;
  group?: string | null; issue?: string | null; lastSyncAt?: Date | null;
  servers?: number | null; channels?: number | null;
  providerUserId?: string | null; avatarHash?: string | null; discriminator?: string | null;
  autoScanEnabled?: boolean | null; nextScanAt?: Date | null; topologyMappedAt?: Date | null; mappedChannels?: number | null;
}): PublicAccount {
  return {
    id: String(account._id), alias: account.alias, identifier: account.identifier,
    status: (account.status ?? "offline") as PublicAccount["status"],
    servers: account.servers ?? 0, channels: account.channels ?? 0,
    lastSync: account.lastSyncAt?.toISOString() ?? "Never", security: account.issue ? "warning" : "secure",
    group: account.group || "Primary", color: "#6B6965", ...(account.issue ? { issue: account.issue } : {}),
    autoScanEnabled: account.autoScanEnabled ?? true, nextScanAt: account.nextScanAt?.toISOString(), topologyMappedAt: account.topologyMappedAt?.toISOString(), mappedChannels: account.mappedChannels ?? 0,
    ...(account.providerUserId ? { avatarUrl: discordAvatarUrl({ id: account.providerUserId, avatar: account.avatarHash, discriminator: account.discriminator ?? account.identifier.match(/#(\d{4})$/)?.[1] }) } : {}),
  };
}

export const mongoAccounts: AccountStore = {
  async list() { return (await Account.find({ removing: { $ne: true } }).sort({ createdAt: -1 }).lean()).map(publicAccount); },
  async save(identity, encryptedCredential) {
    const update = { $set: {
      alias: identity.global_name || identity.username,
      identifier: identity.discriminator && identity.discriminator !== "0" ? `${identity.username}#${identity.discriminator}` : `@${identity.username}`,
      status: "online", lastSyncAt: new Date(), encryptedCredential,
      avatarHash: identity.avatar ?? null, discriminator: identity.discriminator ?? "0", avatarCheckedAt: new Date(),
      autoScanEnabled: true, nextScanAt: new Date(),
    }, $unset: { issue: 1 } };
    let account;
    try {
      account = await Account.findOneAndUpdate({ providerUserId: identity.id, removing: { $ne: true } }, update, { upsert: true, returnDocument: "after", runValidators: true });
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      account = await Account.findOneAndUpdate({ providerUserId: identity.id, removing: { $ne: true } }, update, { returnDocument: "after", runValidators: true });
    }
    if (!account) throw new Error("Account save failed.");
    return publicAccount(account);
  },
  async disconnect(id, stopScans) {
    if (!/^[a-f\d]{24}$/i.test(id)) return null;
    const account = await Account.findByIdAndUpdate(id, {
      $set: { status: "offline", removing: true }, $unset: { encryptedCredential: 1 },
    }, { returnDocument: "after" });
    if (!account) return null;
    // Revocation is visible to every worker before draining and deleting indexed data.
    await stopScans?.(id);
    await ScanJob.updateMany({ accountId: id, active: true }, { $set: { status: "cancelled", active: false }, $unset: { leaseId: 1, leaseUntil: 1 } });
    const servers = await Server.find({ accountId: id }).select("_id").lean();
    const serverIds = servers.map((server) => server._id);
    const channels = await Channel.find({ serverId: { $in: serverIds } }).select("_id").lean();
    await IndexedMessage.deleteMany({ channelId: { $in: channels.map((channel) => channel._id) } });
    await Channel.deleteMany({ serverId: { $in: serverIds } });
    await SuspiciousAccount.deleteMany({ serverId: { $in: serverIds } });
    await Server.deleteMany({ accountId: id });
    await ScanJob.deleteMany({ accountId: id });
    const notices = await ScanNotification.find({ accountId: id }).select("_id").lean();
    await NotificationReceipt.deleteMany({ notificationId: { $in: notices.map((notice) => notice._id) } });
    await ScanNotification.deleteMany({ accountId: id });
    await Account.deleteOne({ _id: id, removing: true });
    return { id, removed: true };
  },
  async clearAll(stopScans) {
    // Includes interrupted removals so retrying also completes their cleanup.
    const accounts = await Account.find().select("_id").lean();
    let removed = 0;
    for (const account of accounts) {
      if (await mongoAccounts.disconnect(String(account._id), stopScans)) removed++;
    }
    return { removed };
  },
};

/** Refresh existing profiles at most hourly; failures retain the last known avatar and connection state. */
export function createMongoAccounts(encryptionKey: string | undefined, verify: VerifySession): AccountStore {
  let refreshing: Promise<void> | undefined;
  let closed = false;
  const retryAfter = new Map<string, number>();
  async function refreshAvatars() {
    if (!encryptionKey) return;
    const now = Date.now();
    const accounts = await Account.find({
      removing: { $ne: true }, status: { $in: ["online", "idle"] },
      providerUserId: { $exists: true }, encryptedCredential: { $exists: true },
      $or: [{ avatarCheckedAt: { $exists: false } }, { avatarCheckedAt: { $lt: new Date(now - 3600000) } }],
    }).select("+encryptedCredential").lean();
    // Small batches avoid a burst of profile requests when upgrading an existing workspace.
    for (let index = 0; index < accounts.length; index += 2) {
      if (closed) break;
      await Promise.all(accounts.slice(index, index + 2).map(async (account) => {
        const id = String(account._id);
        if ((retryAfter.get(id) ?? 0) > now) return;
        retryAfter.set(id, now + 300000);
        try {
          const session = JSON.parse(decryptCredential(account.encryptedCredential!, encryptionKey)) as DiscordSession;
          const identity = await verify(session);
          if (closed) return;
          if (identity.id !== account.providerUserId) return;
          await Account.updateOne({ _id: account._id, removing: { $ne: true }, encryptedCredential: account.encryptedCredential }, { $set: {
            avatarHash: identity.avatar ?? null, discriminator: identity.discriminator ?? "0", avatarCheckedAt: new Date(),
          } });
          retryAfter.delete(id);
        } catch { /* An unavailable profile must not break account listing or revoke a saved session. */ }
      }));
    }
  }
  return {
    ...mongoAccounts,
    async list() {
      // Listing a large fleet must not wait for upstream profile requests.
      if (!closed) refreshing ??= refreshAvatars().catch(() => {}).finally(() => { refreshing = undefined; });
      return mongoAccounts.list();
    },
    async close() { closed = true; await refreshing; },
  };
}
