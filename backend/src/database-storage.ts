import mongoose from "mongoose";

// Atlas Free quota uses uncompressed BSON data plus indexes, rather than compressed disk allocation.
// https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/
export const ATLAS_FREE_STORAGE_BYTES = 512 * 1024 * 1024;

export function storageFromStats(stats: { dataSize?: number; indexSize?: number }) {
  const { dataSize, indexSize } = stats;
  if (typeof dataSize !== "number" || !Number.isFinite(dataSize) || dataSize < 0
    || typeof indexSize !== "number" || !Number.isFinite(indexSize) || indexSize < 0) throw new Error("Database storage statistics are unavailable.");
  return { dataBytes: dataSize, indexBytes: indexSize, usedBytes: dataSize + indexSize,
    limitBytes: ATLAS_FREE_STORAGE_BYTES, scope: "database" as const, updatedAt: new Date().toISOString() };
}

export async function databaseStorage() {
  if (!mongoose.connection.db) throw new Error("Database is unavailable.");
  return storageFromStats(await mongoose.connection.db.stats({ scale: 1, maxTimeMS: 5000 }));
}
