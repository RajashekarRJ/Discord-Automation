import { describe, expect, it } from "vitest";
import { ATLAS_FREE_STORAGE_BYTES, storageFromStats } from "../src/database-storage.js";

describe("Atlas Free storage usage", () => {
  it("uses uncompressed document size plus indexes for the free-tier quota", () => {
    const stats = { dataSize: 90 * 1024 * 1024, indexSize: 10 * 1024 * 1024, storageSize: 5 * 1024 * 1024 };
    expect(storageFromStats(stats)).toMatchObject({ usedBytes: 100 * 1024 * 1024, dataBytes: stats.dataSize, indexBytes: stats.indexSize,
      limitBytes: 512 * 1024 * 1024, scope: "database" });
    expect(ATLAS_FREE_STORAGE_BYTES).toBe(536870912);
  });
  it("reports zero only when MongoDB reports an empty database", () => {
    expect(storageFromStats({ dataSize: 0, indexSize: 0 }).usedBytes).toBe(0);
    for (const stats of [{}, { dataSize: 1 }, { dataSize: -1, indexSize: 0 }, { dataSize: NaN, indexSize: 0 }]) expect(() => storageFromStats(stats)).toThrow();
  });
});
