import { lookup as systemLookup, type LookupAddress } from "node:dns";
import { Resolver } from "node:dns/promises";
import type { LookupFunction } from "node:net";

/** Atlas-only fallback for a failed OS lookup. The driver retains the original hostname and TLS verification. */
export function createMongoLookup(deps: { system?: LookupFunction; resolve?: (host: string, family: 4 | 6) => Promise<{ addresses: LookupAddress[]; ttl: number }>; delayMs?: number } = {}): LookupFunction {
  const resolver = new Resolver({ timeout: 2000, tries: 1 }); resolver.setServers(["1.1.1.1", "8.8.8.8"]);
  const resolve = deps.resolve ?? (async (host: string, family: 4 | 6) => {
    const records = family === 6 ? await resolver.resolve6(host, { ttl: true }) : await resolver.resolve4(host, { ttl: true });
    return { addresses: records.map(record => ({ address: record.address, family })), ttl: Math.min(60, ...records.map(record => record.ttl)) };
  });
  const cache = new Map<string, { addresses: LookupAddress[]; until: number }>(); const pending = new Map<string, Promise<LookupAddress[]>>();
  const fallback = (host: string, family: 4 | 6) => {
    const key = `${family}:${host}`; const previous = cache.get(key); if (previous && previous.until > Date.now()) return Promise.resolve(previous.addresses);
    if (pending.has(key)) return pending.get(key)!;
    const promise = resolve(host, family).then(result => {
      if (!result.addresses.length) throw Object.assign(new Error("No Atlas address was returned."), { code: "ENOTFOUND" });
      if (cache.size >= 64) cache.delete(cache.keys().next().value!);
      cache.set(key, { addresses: result.addresses, until: Date.now() + Math.max(1, Math.min(result.ttl, 60)) * 1000 }); return result.addresses;
    }).finally(() => pending.delete(key)); pending.set(key, promise); return promise;
  };
  const lookup: LookupFunction = deps.system ?? systemLookup;
  return (hostname, options, callback) => {
    if (!hostname.toLowerCase().endsWith(".mongodb.net")) { lookup(hostname, options, callback); return; }
    const preferredFamily = options.family === 6 || options.family === "IPv6" ? 6 : 4;
    const cached = cache.get(`${preferredFamily}:${hostname}`);
    if (cached && cached.until > Date.now()) {
      queueMicrotask(() => callback(null, options.all ? cached.addresses.map(address => ({ ...address })) : cached.addresses[0].address, preferredFamily));
      return;
    }
    let settled = false, started = false;
    const finish: typeof callback = (error, address, family) => { if (settled) return; settled = true; clearTimeout(timer); callback(error, address, family); };
    const useFallback = () => {
      if (started || settled) return; started = true;
      const family = preferredFamily;
      void fallback(hostname, family).then(addresses => finish(null, options.all ? addresses : addresses[0].address, family)).catch(error => finish(error as NodeJS.ErrnoException, "", family));
    };
    const timer = setTimeout(useFallback, deps.delayMs ?? 3000); timer.unref();
    lookup(hostname, options, (error, address, family) => {
      if (!error) finish(null, address, family);
      else if (["ENOTFOUND", "EAI_AGAIN", "ETIMEDOUT"].includes(error.code ?? "")) useFallback();
      else finish(error, address, family);
    });
  };
}
