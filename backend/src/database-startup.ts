export function transientDatabaseError(error: unknown): boolean {
  const seen = new Set<unknown>();
  for (let current = error, depth = 0; current && typeof current === "object" && depth < 5 && !seen.has(current); depth++) {
    seen.add(current);
    const value = current as { name?: string; code?: unknown; cause?: unknown; errorLabelSet?: Set<string> };
    if (/Network|ServerSelection|Timeout/.test(value.name ?? "") || ["ENOTFOUND", "EAI_AGAIN", "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", 91, 11600, 11602].includes(value.code as string | number) || value.errorLabelSet?.has("RetryableError") || value.errorLabelSet?.has("SystemOverloadedError")) return true;
    current = value.cause;
  }
  return false;
}

/** Recover after a temporary DNS/election failure; configuration failures still fail fast. */
export async function initializeDatabase<T>(operation: () => Promise<T>, options: { disconnect: () => Promise<void>; sleep: (milliseconds: number) => Promise<void>; warn: (seconds: number) => void }): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await operation(); }
    catch (error) {
      await options.disconnect().catch(() => {});
      if (!transientDatabaseError(error)) throw error;
      const delay = Math.min(30000, 2000 * 2 ** Math.min(attempt, 4));
      options.warn(delay / 1000); await options.sleep(delay);
    }
  }
}
