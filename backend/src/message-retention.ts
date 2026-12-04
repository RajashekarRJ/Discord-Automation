import { IndexedMessage } from "./models/domain.js";
import { MESSAGE_RETENTION_SECONDS, scanWindow } from "./scan-window.js";

/** Update existing installations as well as creating the index for new databases. */
export async function ensureMessageRetentionIndex() {
  const collection = IndexedMessage.collection;
  const indexes = await collection.indexes().catch((error: unknown) => {
    if ((error as { code?: number }).code === 26) return [];
    throw error;
  });
  const index = indexes.find((item) => item.key.sentAt === 1 && Object.keys(item.key).length === 1);
  if (!index) {
    await collection.createIndex({ sentAt: 1 }, { expireAfterSeconds: MESSAGE_RETENTION_SECONDS });
  } else if (index.expireAfterSeconds !== MESSAGE_RETENTION_SECONDS) {
    await IndexedMessage.db.db!.command({ collMod: collection.name, index: { name: index.name, expireAfterSeconds: MESSAGE_RETENTION_SECONDS } });
  }
}

/** Remove expired records immediately on startup; the MongoDB TTL index handles ongoing expiry. */
export async function pruneExpiredMessages(now = new Date()) {
  return IndexedMessage.deleteMany({ sentAt: { $lt: scanWindow(now).since } });
}
