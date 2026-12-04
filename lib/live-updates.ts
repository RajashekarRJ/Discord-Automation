"use client";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { API_BASE } from "@/lib/api";
import type { NotificationItem, ScanJob } from "@/types";

export type LiveUpdate = { type: "ready" | "accounts" | "opportunities"; data?: unknown } | { type: "channels"; data: { providerChannelId: string } } | { type: "scan"; data: ScanJob } | { type: "scan-history-cleared"; data: { before: string } } | { type: "notification"; data: NotificationItem & { newMessages?: number } };
type Status = "connecting" | "live" | "reconnecting";
const listeners = new Set<(event: LiveUpdate) => void>();
const statusListeners = new Set<() => void>();
let source: AbortController | undefined;
let retry: ReturnType<typeof setTimeout> | undefined;
let status: Status = "connecting";
const setStatus = (next: Status) => { if (status !== next) { status = next; for (const listener of statusListeners) listener(); } };
function start() {
  if (source || typeof window === "undefined") return;
  const active = new AbortController(); source = active;
  let signedOut = false;
  const dispatch = (event: LiveUpdate) => { for (const listener of listeners) { try { listener(event); } catch { /* Keep independent subscribers connected. */ } } };
  void (async () => {
    try {
      const response = await fetch(`${API_BASE}/api/live`, { credentials: "include", cache: "no-store", headers: { Accept: "text/event-stream" }, signal: active.signal });
      if (response.status === 401) {
        signedOut = true;
        if (window.location.pathname !== "/login") window.location.assign("/login");
        return;
      }
      if (!response.ok || !response.body || !response.headers.get("content-type")?.includes("text/event-stream")) throw new Error("Live stream unavailable.");
      const reader = response.body.getReader(); const decoder = new TextDecoder(); let pending = "";
      while (!active.signal.aborted) {
        const chunk = await reader.read(); if (chunk.done) break;
        pending += decoder.decode(chunk.value, { stream: true });
        if (pending.length > 1000000) throw new Error("Invalid live frame.");
        let split = pending.indexOf("\n\n");
        while (split >= 0) {
          const frame = pending.slice(0, split); pending = pending.slice(split + 2);
          const name = frame.split("\n").find((line) => line.startsWith("event: "))?.slice(7);
          const data = frame.split("\n").filter((line) => line.startsWith("data: ")).map((line) => line.slice(6)).join("\n");
          if (name === "ready") { setStatus("live"); dispatch({ type: "ready" }); }
          else if (name === "update" && data) { try { dispatch(JSON.parse(data) as LiveUpdate); } catch { /* Ignore malformed frames and keep reading. */ } }
          split = pending.indexOf("\n\n");
        }
      }
    } catch { /* Retry transport interruptions; expired sessions return to sign-in instead. */ }
    finally {
      if (source !== active) return;
      source = undefined;
      if (!signedOut && (listeners.size || statusListeners.size)) { setStatus("reconnecting"); retry = setTimeout(start, 2000); }
    }
  })();
}
function stopIfUnused() { if (!listeners.size && !statusListeners.size) { clearTimeout(retry); source?.abort(); source = undefined; status = "connecting"; } }
export function subscribeLive(listener: (event: LiveUpdate) => void) { listeners.add(listener); start(); return () => { listeners.delete(listener); stopIfUnused(); }; }
export function useLiveUpdates(callback: (event: LiveUpdate) => void) {
  const current = useRef(callback); current.current = callback;
  useEffect(() => subscribeLive((event) => current.current(event)), []);
}
export function useLiveStatus() {
  return useSyncExternalStore((listener) => { statusListeners.add(listener); start(); return () => { statusListeners.delete(listener); stopIfUnused(); }; }, () => status, () => "connecting" as Status);
}
