import type { Account, ScanJob } from "../types/index.js";

/** During discovery, the job is the source of live totals; account totals are committed at completion. */
export function accountsWithScanProgress(accounts: Account[], jobs: ScanJob[]): Account[] {
  return accounts.map((account) => {
    const job = jobs.find((job) => job.accountId === account.id);
    if (!job || !["online", "idle"].includes(account.status) || !["processing", "paused"].includes(job.status) || job.progress < 5) return account;
    const servers = job.servers;
    if (servers === undefined || !Number.isFinite(servers) || servers < 0 || !Number.isFinite(job.channels) || job.channels < 0) return account;
    return { ...account, servers, channels: job.channels };
  });
}
