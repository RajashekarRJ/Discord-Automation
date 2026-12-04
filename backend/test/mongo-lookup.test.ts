import { describe, expect, it, vi } from "vitest";
import type { LookupFunction } from "node:net";
import { createMongoLookup } from "../src/mongo-lookup.js";
const host = "member.example.mongodb.net";
const missing = Object.assign(new Error("Synthetic DNS failure"), { code: "ENOTFOUND" });
const failedSystem: LookupFunction = (_host, _options, callback) => callback(missing, "", 4);
const read = (lookup: LookupFunction, name = host, all = false) => new Promise<unknown>((resolve, reject) => lookup(name, { all }, (error, address) => error ? reject(error) : resolve(address)));

describe("MongoDB Atlas DNS recovery", () => {
  it("uses a successful OS lookup without contacting a fallback resolver", async () => {
    const resolve = vi.fn(); const system: LookupFunction = (_host, _options, callback) => callback(null, "192.0.2.1", 4);
    await expect(read(createMongoLookup({ system, resolve }))).resolves.toBe("192.0.2.1"); expect(resolve).not.toHaveBeenCalled();
  });
  it("coalesces and caches Atlas fallbacks and preserves the all-address callback shape", async () => {
    const resolve = vi.fn(async (_host: string, _family: 4 | 6) => ({ addresses: [{ address: "192.0.2.2", family: 4 }], ttl: 30 }));
    const system = vi.fn<LookupFunction>(failedSystem); const lookup = createMongoLookup({ system, resolve });
    const results = await Promise.all([read(lookup), read(lookup, host, true)]);
    expect(results).toEqual(["192.0.2.2", [{ address: "192.0.2.2", family: 4 }]]);
    await read(lookup); expect(resolve).toHaveBeenCalledTimes(1); expect(resolve.mock.calls[0]?.[0]).toBe(host); expect(system).toHaveBeenCalledTimes(2);
  });
  it("keeps non-Atlas lookups on the configured system resolver", async () => {
    const resolve = vi.fn(); await expect(read(createMongoLookup({ system: failedSystem, resolve }), "database.internal")).rejects.toMatchObject({ code: "ENOTFOUND" }); expect(resolve).not.toHaveBeenCalled();
  });
  it("recovers a hanging lookup and invokes the callback only once", async () => {
    vi.useFakeTimers();
    try {
      let late: Parameters<LookupFunction>[2] | undefined;
      const system: LookupFunction = (_host, _options, callback) => { late = callback; };
      const resolve = vi.fn(async () => ({ addresses: [{ address: "192.0.2.3", family: 4 }], ttl: 30 }));
      const callback = vi.fn(); createMongoLookup({ system, resolve, delayMs: 3000 })(host, {}, callback);
      await vi.advanceTimersByTimeAsync(3000); late?.(null, "192.0.2.4", 4);
      expect(callback).toHaveBeenCalledTimes(1); expect(callback.mock.calls[0][1]).toBe("192.0.2.3");
    } finally { vi.useRealTimers(); }
  });
  it("surfaces an unsuccessful fallback instead of fabricating an address", async () => {
    const resolve = vi.fn(async () => { throw missing; }); await expect(read(createMongoLookup({ system: failedSystem, resolve }))).rejects.toMatchObject({ code: "ENOTFOUND" });
  });
});
