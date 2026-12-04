"use client";
import { useEffect, useRef } from "react";
import { useLiveUpdates } from "@/lib/live-updates";
import type { NotificationItem } from "@/types";
import { useApp } from "./providers";

export const DESKTOP_ALERTS_KEY = "orbitsentry:desktop-alerts";
export function LiveNotifications() {
  const { toast, settings } = useApp();
  const pending = useRef(new Map<string, { note: NotificationItem; messages: number }>());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useLiveUpdates((event) => {
    if (event.type !== "notification") return;
    if ((event.data.tone === "danger" || event.data.tone === "warn") && !settings.notifications.syncFailed) return;
    if (event.data.tone === "ok" && !settings.notifications.scanComplete) return;
    if (event.data.tone === "info" && !settings.notifications.opportunity) return;
    const previous = pending.current.get(event.data.id);
    pending.current.set(event.data.id, { note: event.data, messages: (previous?.messages ?? 0) + (event.data.newMessages ?? 0) });
    if (timer.current) return;
    timer.current = setTimeout(() => {
      timer.current = undefined;
      const updates = [...pending.current.values()]; pending.current.clear();
      const messages = updates.reduce((sum, update) => sum + update.messages, 0);
      const text = updates.length === 1 ? `${updates[0].note.title}: ${updates[0].note.body}` : `${updates.length} account updates${messages ? ` · ${messages} new messages saved` : ""}`;
      toast(text, updates.some((update) => update.note.tone === "danger") ? "danger" : "info");
      try {
        if ("Notification" in window && Notification.permission === "granted" && localStorage.getItem(DESKTOP_ALERTS_KEY) === "true") {
          new Notification("OrbitSentry", { body: text, tag: "orbitsentry-account-updates", icon: "/orbitsentry-logo.png?v=transparent-red" });
        }
      } catch { /* In-app alerts remain available if desktop alerts are unavailable. */ }
    }, 1000);
  });
  useEffect(() => () => clearTimeout(timer.current), []);
  return null;
}
