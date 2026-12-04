"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { useLiveUpdates } from "./live-updates";
import { mergeMessageHistory } from "./message-history";
import type { Message } from "@/types";

type Session = { id: string; ready: boolean; live: boolean; refreshing: boolean; olderBusy: boolean; before: string | null; after: string | null; until: string | null; since: string; lastRefreshAt?: number; catchupUntil?: string; timer?: ReturnType<typeof setTimeout> };
export function useChannelMessages(channelId: string, restricted: boolean, accountIds: string[]) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [olderError, setOlderError] = useState<string | null>(null);
  const [hasOlder, setHasOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [historyChecked, setHistoryChecked] = useState(false);
  const current = useRef<Session | null>(null);
  const ids = useRef(accountIds); ids.current = accountIds;
  const liveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const merge = useCallback((session: Session, rows: Message[], since: string) => {
    session.since = since;
    setMessages((previous) => current.current === session ? mergeMessageHistory(previous, rows, since) : previous);
  }, []);
  const first = useCallback(async (session: Session) => {
    if (session.refreshing || !session.live) return;
    session.refreshing = true; session.lastRefreshAt = Date.now(); setLoading(true);
    try {
      const page = await api.getMessages(session.id, { source: "discord" });
      if (current.current !== session || !session.live) return;
      session.ready = true; session.before = page.pagination.nextCursor; session.after = page.pagination.newestCursor; session.until = page.pagination.windowEndAt;
      merge(session, page.data, page.pagination.windowStartAt); setHasOlder(page.pagination.hasMore); setUpdatedAt(page.pagination.windowEndAt); setError(page.sync?.error ?? null); setHistoryChecked(!!page.sync?.checked);
    } catch (error) { if (current.current === session) setError(error instanceof Error ? error.message : "Could not load messages."); }
    finally { session.refreshing = false; if (current.current === session) setLoading(false); }
  }, [merge]);
  const refresh = useCallback(async function refreshNow(revalidate = false) {
    const session = current.current;
    if (!session?.live || session.refreshing) return;
    if (!session.ready || !session.after) { await first(session); return; }
    session.refreshing = true; session.lastRefreshAt = Date.now(); setRefreshing(true);
    const until = session.catchupUntil ?? new Date().toISOString();
    let continueLater = false;
    try {
      for (let pageNumber = 0; pageNumber < 5; pageNumber++) {
        const page = await api.getMessages(session.id, { source: "discord", after: session.after!, until });
        if (current.current !== session || !session.live) return;
        merge(session, page.data, page.pagination.windowStartAt);
        session.after = page.pagination.newestCursor ?? session.after;
        setUpdatedAt(page.pagination.windowEndAt); setError(page.sync?.error ?? null); if (page.sync?.checked) setHistoryChecked(true);
        if (!page.pagination.hasMore || !page.pagination.nextCursor || !page.data.length) { session.catchupUntil = undefined; break; }
        session.after = page.pagination.nextCursor;
        if (pageNumber === 4) { session.catchupUntil = until; continueLater = true; }
      }
      if (revalidate && !continueLater) {
        const latest = await api.getMessages(session.id, { source: "discord" });
        if (current.current !== session || !session.live) return;
        merge(session, latest.data, latest.pagination.windowStartAt);
      }
    } catch (error) { if (current.current === session) setError(error instanceof Error ? error.message : "Message refresh failed."); }
    finally {
      session.refreshing = false;
      if (current.current === session) {
        setRefreshing(false);
        if (continueLater && session.live) session.timer = setTimeout(() => void refreshNow(), 250);
      }
    }
  }, [first, merge]);
  const loadOlder = useCallback(async () => {
    const session = current.current;
    if (!session?.live || !session.ready || !session.before || session.olderBusy) return;
    session.olderBusy = true; setLoadingOlder(true); setOlderError(null);
    try {
      const page = await api.getMessages(session.id, { source: "discord", before: session.before, ...(session.until ? { until: session.until } : {}) });
      if (current.current !== session || !session.live) return;
      session.before = page.pagination.nextCursor;
      merge(session, page.data, page.pagination.windowStartAt); setHasOlder(page.pagination.hasMore);
    } catch (error) { if (current.current === session) setOlderError(error instanceof Error ? error.message : "Could not load earlier messages."); }
    finally { session.olderBusy = false; if (current.current === session) setLoadingOlder(false); }
  }, [merge]);
  useLiveUpdates((event) => {
    if (event.type !== "scan" || !ids.current.includes(event.data.accountId ?? "") || liveTimer.current) return;
    liveTimer.current = setTimeout(() => { liveTimer.current = undefined; void refresh(); }, Math.max(1000, 5000 - (Date.now() - (current.current?.lastRefreshAt ?? 0))));
  });
  useEffect(() => {
    const session: Session = { id: channelId, ready: false, live: !!channelId && !restricted, refreshing: false, olderBusy: false, before: null, after: null, until: null, since: new Date().toISOString() };
    current.current = session;
    setMessages([]); setError(null); setOlderError(null); setHasOlder(false); setLoadingOlder(false); setRefreshing(false); setUpdatedAt(null); setHistoryChecked(false); setLoading(session.live);
    if (session.live) void first(session);
    const interval = setInterval(() => { if (session.live) void refresh(); }, 10000);
    return () => { session.live = false; clearInterval(interval); clearTimeout(session.timer); clearTimeout(liveTimer.current); liveTimer.current = undefined; };
  }, [channelId, restricted, first, refresh]);
  const matches = current.current?.id === channelId && !restricted;
  return { messages: matches ? messages : [], loading: !!channelId && !restricted && (!matches || loading), error: matches ? error : null,
    olderError: matches ? olderError : null, hasOlder: matches && hasOlder, loadingOlder: matches && loadingOlder, refreshing: matches && refreshing, updatedAt: matches ? updatedAt : null, historyChecked: matches && historyChecked, refresh, loadOlder };
}
