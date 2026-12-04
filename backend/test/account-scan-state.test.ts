import { describe, expect, it } from "vitest";
import { accountsWithScanProgress } from "../../lib/account-scan-state.js";
import type { Account, ScanJob } from "../../types/index.js";

const account: Account = { id: "a1", alias: "Test", identifier: "@test", status: "online", servers: 0, channels: 0, lastSync: "Never", security: "secure", group: "Primary", color: "#8647F5" };
const job: ScanJob = { id: "j1", accountId: "a1", account: "Test", server: "All", status: "processing", progress: 7, servers: 21, channels: 47, messages: 2130, lastActivity: "Now" };

describe("live account totals", () => {
  it("matches the screenshot's live job counts instead of stale zero totals", () => {
    expect(accountsWithScanProgress([account], [job])[0]).toMatchObject({ servers: 21, channels: 47 });
    expect(account).toMatchObject({ servers: 0, channels: 0 });
  });
  it("updates when channel counts change without a job status transition", () => {
    expect(accountsWithScanProgress([account], [{ ...job, channels: 48 }])[0].channels).toBe(48);
  });
  it("keeps live counts while a scan is paused", () => {
    expect(accountsWithScanProgress([account], [{ ...job, status: "paused" }])[0].channels).toBe(47);
  });
  it.each(["queued", "completed", "failed", "cancelled", "restricted"] as const)("uses saved totals for %s jobs", (status) => {
    expect(accountsWithScanProgress([account], [{ ...job, status }])[0]).toBe(account);
  });
  it.each(["offline", "error"] as const)("does not revive a disconnected %s account from an old job", (status) => {
    const disconnected = { ...account, status };
    expect(accountsWithScanProgress([disconnected], [job])[0]).toBe(disconnected);
  });
  it("preserves saved totals until server discovery has started", () => {
    const saved = { ...account, servers: 10, channels: 30 };
    expect(accountsWithScanProgress([saved], [{ ...job, progress: 0, servers: 0, channels: 0 }])[0]).toBe(saved);
  });
  it("does not mix accounts or replace the latest job with an older scan", () => {
    expect(accountsWithScanProgress([account], [{ ...job, accountId: "other" }])[0]).toBe(account);
    expect(accountsWithScanProgress([account], [{ ...job, status: "failed" }, job])[0]).toBe(account);
  });
  it("rejects invalid counter values", () => {
    expect(accountsWithScanProgress([account], [{ ...job, channels: NaN }])[0]).toBe(account);
    expect(accountsWithScanProgress([account], [{ ...job, servers: -1 }])[0]).toBe(account);
  });
});
