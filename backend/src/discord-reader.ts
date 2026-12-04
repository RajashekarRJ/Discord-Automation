import { setTimeout as sleep } from "node:timers/promises";
import type { DiscordSession } from "./account-import.js";

export class DiscordReadError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export type DiscordGet = (path: string) => Promise<unknown>;
export type DiscordReaderFactory = (session: DiscordSession, checkpoint: () => Promise<void>) => DiscordGet;

export function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(new Error("Scan stopped."));
    if (signal.aborted) { promise.catch(() => {}); abort(); return; }
    signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

/** Read-only client. Every retry checks job state and uses the same fixed Discord origin. */
export function discordReader(session: DiscordSession, checkpoint: () => Promise<void>, delayMs = 300, transport: typeof fetch = fetch, wait: (ms: number) => Promise<unknown> = sleep, signal?: AbortSignal): DiscordGet {
  return async (path) => {
    if (!/^\/(?:users\/@me\/guilds(?:\?|$)|users\/@me\/relationships$|users\/\d+$|users\/\d+\/profile\?with_mutual_guilds=false&with_mutual_friends=false(?:&guild_id=\d+)?$|guilds\/\d+\/(?:channels|threads\/active|roles|members\/\d+)$|channels\/\d+\/threads\/search\?|channels\/\d+\/messages(?:\?|\/\d+$))/.test(path)) throw new DiscordReadError(400, "Unsupported scan resource.");
    for (let attempt = 0; attempt < 4; attempt++) {
      await checkpoint();
      await (signal ? abortable(wait(delayMs), signal) : wait(delayMs));
      await checkpoint();
      let response: Response;
      try {
        response = await transport(`https://discord.com/api/v10${path}`, {
          method: "GET", headers: { Authorization: session.authorization!, ...(session.cookie ? { Cookie: session.cookie } : {}) },
          redirect: "error", signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000),
        });
      } catch {
        if (!signal?.aborted && attempt < 3) {
          await (signal ? abortable(wait(500 * 2 ** attempt), signal) : wait(500 * 2 ** attempt));
          continue;
        }
        throw new DiscordReadError(502, "Could not reach Discord. Try scanning again.");
      }
      await checkpoint();
      if (response.status === 429) {
        const body = await response.json().catch(() => null) as { retry_after?: unknown } | null;
        const seconds = Number(body?.retry_after ?? response.headers.get("retry-after") ?? 1);
        if (attempt === 3 || !Number.isFinite(seconds) || seconds < 0 || seconds > 30) throw new DiscordReadError(429, "Discord is rate limiting this session. Try scanning again later.");
        const waiting = wait(Math.max(100, Math.ceil(seconds * 1000)));
        await (signal ? abortable(waiting, signal) : waiting);
        continue;
      }
      if (response.status === 401) throw new DiscordReadError(401, "Discord authorization has expired or cannot access this API. Reconnect the account with a valid session.");
      if (response.status === 403) throw new DiscordReadError(403, "Discord denied access. Check the account's permissions and OAuth scopes.");
      if (response.status === 404) throw new DiscordReadError(404, "This Discord resource is no longer accessible.");
      if (response.status >= 500 && attempt < 3) {
        await (signal ? abortable(wait(500 * 2 ** attempt), signal) : wait(500 * 2 ** attempt));
        continue;
      }
      if (!response.ok) throw new DiscordReadError(502, "Discord could not complete the scan request. Try again later.");
      try { return await response.json(); } catch {
        if (attempt === 3) throw new DiscordReadError(502, "Discord returned an invalid scan response.");
        await (signal ? abortable(wait(500 * 2 ** attempt), signal) : wait(500 * 2 ** attempt));
      }
    }
    throw new DiscordReadError(429, "Discord is rate limiting this session.");
  };
}
