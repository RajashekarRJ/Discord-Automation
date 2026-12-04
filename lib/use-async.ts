"use client";
import { useCallback, useEffect, useRef, useState, type SetStateAction } from "react";
import type { ApiResult } from "@/types";

/** Loads data through an API adapter, exposing loading / error / retry. Re-runs when `deps` change. */
export function useAsync<T>(fn: () => Promise<ApiResult<T>>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [demo, setDemo] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const seq = useRef(0);
  const hasData = useRef(false);
  // The request currently in flight and whether another reload was asked for while it ran.
  const inFlight = useRef<number | null>(null);
  const queued = useRef(false);
  const mounted = useRef(true);
  // A successful mutation supersedes any fetch that started before it.
  const updateData = useCallback((value: SetStateAction<T | null>) => {
    ++seq.current;
    hasData.current = true;
    setData(value);
    setLoading(false);
    setError(null);
  }, []);

  const start = useCallback(() => {
    const id = ++seq.current;
    inFlight.current = id;
    queued.current = false;
    if (!hasData.current) setLoading(true);
    setError(null);
    fnRef.current()
      .then((r) => { if (id === seq.current) { hasData.current = true; setData(r.data); setDemo(r.demo); } })
      .catch((e) => { if (id === seq.current) setError(e instanceof Error ? e.message : "Something went wrong"); })
      .finally(() => {
        if (id === seq.current) setLoading(false);
        if (inFlight.current !== id) return;
        inFlight.current = null;
        if (queued.current && mounted.current) start();
      });
  }, []);

  // Reloads coalesce: a slow request is allowed to finish instead of being discarded by every refresh
  // signal (live scan updates can arrive faster than some endpoints respond). One follow-up request
  // then runs so changes made meanwhile are still picked up.
  const run = useCallback(() => {
    if (inFlight.current !== null) { queued.current = true; return; }
    start();
  }, [start]);

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // Changed inputs make any in-flight request obsolete, so start fresh rather than queueing.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { hasData.current = false; setData(null); start(); }, [start, ...deps]);
  return { data, setData: updateData, demo, loading, error, reload: run };
}
