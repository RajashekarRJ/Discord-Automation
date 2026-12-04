import { describe, expect, it, vi } from "vitest";
import { initializeDatabase, transientDatabaseError } from "../src/database-startup.js";

describe("database startup recovery", () => {
  it("recognizes transient DNS/network failures without treating authentication or data conflicts as transient", () => {
    expect(transientDatabaseError({ name: "MongoNetworkError", cause: { code: "ENOTFOUND" } })).toBe(true);
    expect(transientDatabaseError({ name: "MongooseServerSelectionError" })).toBe(true);
    expect(transientDatabaseError({ name: "MongoServerError", code: 18 })).toBe(false);
    expect(transientDatabaseError({ name: "MongoServerError", code: 11000 })).toBe(false);
  });
  it("retries with backoff and continues once MongoDB is available", async () => {
    const operation = vi.fn<() => Promise<void>>().mockRejectedValueOnce({ name: "MongoNetworkError" }).mockRejectedValueOnce({ cause: { code: "EAI_AGAIN" } }).mockResolvedValue(undefined);
    const disconnect = vi.fn(async () => {}), sleep = vi.fn<(milliseconds: number) => Promise<void>>(async () => {}), warn = vi.fn();
    await initializeDatabase(operation, { disconnect, sleep, warn });
    expect(operation).toHaveBeenCalledTimes(3); expect(disconnect).toHaveBeenCalledTimes(2); expect(sleep.mock.calls.map(call => call[0])).toEqual([2000, 4000]);
  });
  it("fails fast for a permanent failure", async () => {
    const error = { name: "MongoServerError", code: 18 }; const sleep = vi.fn(async () => {});
    await expect(initializeDatabase(async () => { throw error; }, { disconnect: async () => {}, sleep, warn: () => {} })).rejects.toBe(error);
    expect(sleep).not.toHaveBeenCalled();
  });
});
