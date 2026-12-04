"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { useLiveUpdates } from "./live-updates";
import type { Opportunity, OpportunityKind, OpportunityPage } from "@/types";

type Session = { live: boolean; busy: boolean; moreBusy: boolean; expanded: boolean; invalidated: boolean; options: { kind: "all" | OpportunityKind; q: string; serverId?: string }; page?: OpportunityPage["pagination"]; pending: boolean; refreshed: number; timer?: ReturnType<typeof setTimeout> };
export function useOpportunities(kind: "all" | OpportunityKind, q: string, serverId: string) {
  const [rows, setRows] = useState<Opportunity[]>([]);
  const [loading, setLoading] = useState(true), [refreshing, setRefreshing] = useState(false), [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null), [moreError, setMoreError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false), [updatedAt, setUpdatedAt] = useState<string>();
  const [updatesAvailable, setUpdatesAvailable] = useState(false);
  const [discovery, setDiscovery] = useState<OpportunityPage["discovery"]>();
  const current = useRef<Session | null>(null);
  const fetchFirst = useCallback(async function refreshSession(session: Session, first = false) {
    if (!session.live || session.busy || session.moreBusy) return;
    session.busy = true; session.pending = false; session.invalidated = false; session.refreshed = Date.now();
    if (first) setLoading(true); else setRefreshing(true);
    try {
      const result = await api.getOpportunities(session.options);
      if (!session.live || current.current !== session) return;
      session.page = result.pagination; setDiscovery(result.discovery);
      session.expanded = false; setUpdatesAvailable(false);
      setRows(result.data); setHasMore(result.pagination.hasMore); setUpdatedAt(result.pagination.windowEndAt); setError(null); setMoreError(null);
    } catch (failure) { if (session.live && current.current === session) setError(failure instanceof Error ? failure.message : "Could not load opportunities."); }
    finally {
      session.busy = false;
      if (session.live && current.current === session) {
        setLoading(false); setRefreshing(false);
        if (session.pending && !session.timer) session.timer = setTimeout(() => { session.timer = undefined; if (session.expanded && !session.invalidated) setUpdatesAvailable(true); else void refreshSession(session); }, Math.max(1000, 5000 - (Date.now() - session.refreshed)));
      }
    }
  }, []);
  const refresh = useCallback(() => { const session = current.current; if (session) void fetchFirst(session); }, [fetchFirst]);
  const loadMore = useCallback(async () => {
    const session = current.current;
    if (!session?.live || session.busy || session.moreBusy || !session.page?.nextCursor) return;
    session.moreBusy = true; setLoadingMore(true); setMoreError(null);
    try {
      const result = await api.getOpportunities({ ...session.options, before: session.page.nextCursor, until: session.page.windowEndAt });
      if (!session.live || current.current !== session) return;
      session.page = result.pagination; setDiscovery(result.discovery);
      session.expanded = true;
      setRows(previous => [...new Map([...previous, ...result.data].filter(row => row.source === "forum" || Date.parse(row.message.time) >= Date.parse(result.pagination.windowStartAt)).map(row => [row.id, row])).values()]);
      setHasMore(result.pagination.hasMore);
    } catch (failure) { if (session.live && current.current === session) setMoreError(failure instanceof Error ? failure.message : "Could not load earlier opportunities."); }
    finally { session.moreBusy = false; if (session.live && current.current === session) { setLoadingMore(false); if (session.invalidated) void fetchFirst(session); else if (session.pending) setUpdatesAvailable(true); } }
  }, [fetchFirst]);
  useLiveUpdates(event => {
    const session = current.current;
    if (!session?.live || !["scan", "channels", "accounts", "opportunities"].includes(event.type)) return;
    session.pending = true;
    if (["channels", "accounts"].includes(event.type)) { session.invalidated = true; setRows([]); }
    if (session.expanded && ["scan", "opportunities"].includes(event.type)) { setUpdatesAvailable(true); return; }
    if (session.timer) return;
    session.timer = setTimeout(() => { session.timer = undefined; if (session.pending) { if (session.expanded && !session.invalidated) setUpdatesAvailable(true); else void fetchFirst(session); } }, Math.max(1000, 5000 - (Date.now() - session.refreshed)));
  });
  useEffect(() => {
    const session: Session = { live: true, busy: false, moreBusy: false, expanded: false, invalidated: false, options: { kind, q, ...(serverId ? { serverId } : {}) }, pending: false, refreshed: 0 };
    current.current = session; setRows([]); setLoading(true); setRefreshing(false); setLoadingMore(false); setHasMore(false); setError(null); setMoreError(null); setUpdatedAt(undefined); setUpdatesAvailable(false);
    void fetchFirst(session, true);
    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && !session.expanded) void fetchFirst(session);
      const cutoff = Date.now() - 86400000; setRows(previous => session.live ? previous.filter(row => row.source === "forum" || Date.parse(row.message.time) >= cutoff) : previous);
    }, 10000);
    return () => { session.live = false; clearTimeout(session.timer); clearInterval(timer); };
  }, [kind, q, serverId, fetchFirst]);
  return { rows, loading, refreshing, loadingMore, error, moreError, hasMore, updatedAt, updatesAvailable, discovery, refresh, loadMore };
}
