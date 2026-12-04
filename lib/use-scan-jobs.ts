"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import type { ScanJob } from "@/types";
import { useLiveUpdates } from "./live-updates";

/** Poll without replacing the page with a loading skeleton on every progress update. */
export function useScanJobs(onChange?: () => void) {
  const [jobs, setJobs] = useState<ScanJob[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const callback = useRef(onChange); callback.current = onChange;
  const signature = useRef("");
  const mounted = useRef(false);
  const busy = useRef(false);
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const incoming = useRef(new Map<string, ScanJob>());
  const refreshAgain = useRef(false);
  const generation = useRef(0);
  const historyClearedBefore = useRef(0);
  const keepJob = useCallback((job: ScanJob) => ["queued", "processing", "paused"].includes(job.status) || Date.parse(job.lastActivity) > historyClearedBefore.current, []);
  const notifyChange = useCallback(() => {
    if (reloadTimer.current) return;
    reloadTimer.current = setTimeout(() => { reloadTimer.current = undefined; callback.current?.(); }, 1000);
  }, []);
  const refresh = useCallback(async () => {
    if (busy.current) { refreshAgain.current = true; return; }
    busy.current = true;
    const version = generation.current;
    try {
      const result = await api.getScanJobs();
      if (!mounted.current || version !== generation.current) return;
      const merged = new Map(result.data.map((job) => [job.id, job]));
      for (const [id, event] of incoming.current) {
        const saved = merged.get(id);
        if (!saved || Date.parse(event.lastActivity) >= Date.parse(saved.lastActivity)) merged.set(id, event);
      }
      setJobs([...merged.values()].filter(keepJob)); setError(null);
      const next = result.data.map((job) => `${job.id}:${job.status}`).join("|");
      if (signature.current !== next) notifyChange();
      signature.current = next;
    } catch (error) { if (mounted.current) setError(error instanceof Error ? error.message : "Could not load scan jobs."); }
    finally { busy.current = false; if (mounted.current) { setLoading(false); if (refreshAgain.current) { refreshAgain.current = false; void refresh(); } } }
  }, [notifyChange, keepJob]);
  const historyCleared = useCallback((before: string) => {
    const cutoff = Date.parse(before);
    if (!Number.isFinite(cutoff) || cutoff <= historyClearedBefore.current) return;
    historyClearedBefore.current = cutoff;
    generation.current++;
    for (const [id, job] of incoming.current) if (!keepJob(job)) incoming.current.delete(id);
    setJobs((current) => current.filter(keepJob));
    void refresh(); notifyChange();
  }, [keepJob, refresh, notifyChange]);
  useLiveUpdates((event) => {
    if (event.type === "ready" || event.type === "accounts") { generation.current++; incoming.current.clear(); void refresh(); notifyChange(); }
    if (event.type === "notification") notifyChange();
    if (event.type === "scan-history-cleared") historyCleared(event.data.before);
    if (event.type === "scan") {
      if (!keepJob(event.data)) return;
      incoming.current.set(event.data.id, event.data);
      if (incoming.current.size > 1000) incoming.current.delete(incoming.current.keys().next().value!);
      setJobs((current) => {
        const index = current.findIndex((job) => job.id === event.data.id);
        if (index < 0) return [event.data, ...current];
        if (Date.parse(current[index].lastActivity) > Date.parse(event.data.lastActivity)) return current;
        const next = [...current]; next[index] = event.data; return next;
      });
      if (["completed", "restricted", "failed", "cancelled", "paused"].includes(event.data.status)) notifyChange();
    }
  });
  useEffect(() => {
    mounted.current = true; void refresh();
    const timer = setInterval(() => { void refresh(); }, 30000);
    return () => { mounted.current = false; clearInterval(timer); clearTimeout(reloadTimer.current); };
  }, [refresh]);
  return { jobs, error, loading, refresh, historyCleared };
}
