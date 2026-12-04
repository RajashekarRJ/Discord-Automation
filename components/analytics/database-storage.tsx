"use client";
import { Database, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { DatabaseStorage } from "@/types";

const mb = (bytes: number) => (bytes / (1024 * 1024)).toLocaleString(undefined, { maximumFractionDigits: 1 });

export function DatabaseStorageUsage({ data, loading, error, onRetry }: { data: DatabaseStorage | null; loading: boolean; error: string | null; onRetry: () => void }) {
  const percent = data ? data.usedBytes / data.limitBytes * 100 : 0;
  return <div aria-label="Database storage usage" className="flex min-w-0 flex-col gap-1.5 rounded-lg px-3 py-3"
    title={data ? `${mb(data.dataBytes)} MB data + ${mb(data.indexBytes)} MB indexes. The ${mb(data.limitBytes)} MB allowance is shared across the cluster.` : undefined}>
    <div className="flex flex-1 items-start gap-1.5 text-[13px] leading-snug text-muted"><Database className="h-3.5 w-3.5 shrink-0 text-subtle" /><span className="truncate">Storage Used</span></div>
    {data && <>
      <div className="flex items-baseline gap-1"><span className="text-[24px] font-medium leading-none tracking-[-0.02em] tabular-nums">{mb(data.usedBytes)}</span><span className="text-xs text-muted">MB</span></div>
      <div className="flex h-[17px] items-center gap-2 text-2xs tabular-nums text-subtle">
        <span className={cn("shrink-0", percent >= 85 && "font-medium text-warn")}>{percent.toFixed(1)}%</span>
        <div className="h-1 min-w-6 flex-1 overflow-hidden rounded-full bg-track" role="progressbar" aria-label="MongoDB storage usage" aria-valuenow={Math.min(100, percent)} aria-valuemin={0} aria-valuemax={100}><div className={cn("h-full rounded-full transition-[width]", percent >= 85 ? "bg-warn" : "bg-subtle")} style={{ width: `${Math.min(100, percent)}%` }} /></div>
        <span className="shrink-0">of {mb(data.limitBytes)} MB</span>
      </div>
    </>}
    {!data && loading && <span className="text-xs text-subtle" role="status">Checking…</span>}
    {error && <div className="flex items-center gap-1 text-xs text-warn" role="alert">{data ? "Refresh failed." : "Unavailable."}<Button size="sm" variant="ghost" className="h-6 px-1.5" onClick={onRetry}><RefreshCw />Retry</Button></div>}
  </div>;
}
