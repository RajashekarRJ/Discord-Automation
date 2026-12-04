export const SCAN_LOOKBACK_DAYS = 1;
export const MESSAGE_RETENTION_SECONDS = SCAN_LOOKBACK_DAYS * 24 * 60 * 60;
export const SCAN_WINDOW_EXPIRED_MESSAGE = "This scan window has expired. Start a new scan.";
const DAY_MS = 24 * 60 * 60 * 1000;
const DISCORD_EPOCH = 1420070400000n;

export function scanWindow(until = new Date()) {
  return { since: new Date(until.getTime() - SCAN_LOOKBACK_DAYS * DAY_MS), until };
}

/** A saved job's upper bound stays fixed, while retention continues to move forward. */
export function scanReadWindow(until: Date, now = new Date()) {
  const original = scanWindow(until);
  return { since: new Date(Math.max(original.since.getTime(), scanWindow(now).since.getTime())), until };
}

/** Discord's after cursor is exclusive: subtract one to include the cutoff millisecond. */
export function afterSnowflake(since: Date): string {
  const first = (BigInt(since.getTime()) - DISCORD_EPOCH) << 22n;
  return (first > 0n ? first - 1n : 0n).toString();
}

export function snowflakeTime(id: string): number {
  return Number((BigInt(id) >> 22n) + DISCORD_EPOCH);
}
