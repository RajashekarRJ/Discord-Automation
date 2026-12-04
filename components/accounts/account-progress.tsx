"use client";
import type { ScanJob } from "@/types";
import { cn } from "@/lib/utils";
import { StatusBadge } from "@/components/ui/badges";

export function AccountProgress({ account, job, issue }: { account: string; job?: ScanJob; issue?: string }) {
  if (!job) return <div className="min-w-[170px] flex-1 text-xs"><span className="text-subtle">No scan yet</span>{issue && <span className="ml-3 text-warn">{issue}</span>}</div>;
  const progress = Math.max(0, Math.min(100, job.progress));
  return <div className="min-w-[170px] flex-1" title={job.error || job.server}>
    <div className="mb-1.5 flex items-center justify-between gap-3 text-xs"><StatusBadge status={job.status} /><span className="font-medium tabular-nums text-muted">{progress}%</span></div>
    <div role="progressbar" aria-label={`${account} scan progress`} aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} className="h-1 overflow-hidden rounded-full bg-track">
      <div className={cn("h-full rounded-full transition-[width] duration-500", job.status === "failed" ? "bg-danger" : job.status === "paused" ? "bg-warn" : job.status === "completed" ? "bg-ok" : job.status === "restricted" ? "bg-orange/70" : job.status === "cancelled" ? "bg-subtle" : "bg-brand")} style={{ width: `${progress}%` }} />
    </div>
    <div className="mt-1.5 flex items-baseline gap-x-3 text-2xs">
      <span className="shrink-0 tabular-nums text-subtle">{job.status === "queued" && job.yields ? "Waiting for next turn" : `${job.messages ?? 0} new messages${job.historyRequests !== undefined ? ` · ${job.historyRequests} requests` : ""}`}</span>
      {issue && <span className="min-w-0 flex-1 text-warn">{issue}</span>}
    </div>
  </div>;
}
