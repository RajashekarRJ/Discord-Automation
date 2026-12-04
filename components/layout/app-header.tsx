"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, Menu, Monitor, Moon, Search, Settings, Sun } from "lucide-react";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { NotificationItem } from "@/types";
import { useApp } from "./providers";
import { DropdownMenu } from "@/components/ui/dropdown";
import { NotificationPanel } from "./notification-panel";
import { useLiveStatus, useLiveUpdates } from "@/lib/live-updates";
import { DESKTOP_ALERTS_KEY } from "./live-notifications";

export function AppHeader({ onMenu }: { onMenu: () => void }) {
  const { settings, update, toast } = useApp();
  const router = useRouter();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unread, setUnread] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [notificationError, setNotificationError] = useState<string | null>(null);
  const [desktop, setDesktop] = useState(false);
  const [mac, setMac] = useState(false);
  const live = useLiveStatus();
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const requestId = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const wrap = useRef<HTMLDivElement>(null);

  const refreshNotifications = useCallback(async () => {
    const id = ++requestId.current;
    try { const result = await api.getNotifications(); if (id !== requestId.current) return; setItems(result.data); setUnread(result.unread); setNextCursor(result.nextCursor); setNotificationError(null); }
    catch { setNotificationError("Could not refresh notifications. Retrying automatically."); }
  }, []);
  useEffect(() => {
    void refreshNotifications();
    try { setDesktop("Notification" in window && Notification.permission === "granted" && localStorage.getItem(DESKTOP_ALERTS_KEY) === "true"); } catch { /* storage unavailable */ }
    const timer = setInterval(() => { void refreshNotifications(); }, 30000);
    return () => { clearInterval(timer); clearTimeout(refreshTimer.current); ++requestId.current; };
  }, [refreshNotifications]);
  useLiveUpdates((event) => {
    if (event.type === "ready") void refreshNotifications();
    if (event.type === "notification") {
      setItems((current) => [event.data, ...current.filter((item) => item.id !== event.data.id)]);
      if (!refreshTimer.current) refreshTimer.current = setTimeout(() => { refreshTimer.current = undefined; void refreshNotifications(); }, 500);
    }
  });
  async function markRead(notes: NotificationItem[]) {
    try { await api.readNotifications(notes.map(({ id, time }) => ({ id, time }))); await refreshNotifications(); }
    catch { toast("Could not save notification read state.", "danger"); }
  }
  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try { const result = await api.getNotifications(nextCursor); setItems((current) => [...new Map([...result.data, ...current].map((item) => [item.id, item])).values()].sort((a, b) => Date.parse(b.time) - Date.parse(a.time))); setNextCursor(result.nextCursor); setUnread(result.unread); }
    catch { setNotificationError("Could not load older notifications. Try again."); }
    finally { setLoadingMore(false); }
  }
  async function toggleDesktop() {
    try {
      if (!("Notification" in window)) { toast("This browser does not support desktop alerts.", "info"); return; }
      const enabled = !desktop && await Notification.requestPermission() === "granted";
      localStorage.setItem(DESKTOP_ALERTS_KEY, String(enabled)); setDesktop(enabled);
      toast(enabled ? "Desktop alerts enabled while OrbitSentry is open" : "Desktop alerts are off", "info");
    } catch { toast("Desktop alerts are unavailable. In-app alerts remain active.", "info"); }
  }
  useEffect(() => {
    setMac(/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent));
    const key = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); input.current?.focus(); } };
    const click = (e: MouseEvent) => { if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("keydown", key);
    document.addEventListener("mousedown", click);
    return () => { window.removeEventListener("keydown", key); document.removeEventListener("mousedown", click); };
  }, []);

  const dark = settings.theme === "dark";
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line/70 bg-bg px-3 sm:px-4 lg:px-6">
      <button className="flex h-9 w-9 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-fg lg:hidden" aria-label="Open navigation" onClick={onMenu}><Menu className="h-5 w-5" /></button>
      <form
        role="search"
        className="relative min-w-0 max-w-[480px] flex-1"
        onSubmit={(e) => { e.preventDefault(); if (q.trim().length >= 2) router.push(`/search?q=${encodeURIComponent(q.trim())}`); else toast("Enter at least two characters", "info"); }}
      >
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle" />
        {/* Browser tooling can add data-sharkid before hydration; tolerate attribute-only differences on this control. */}
        <input suppressHydrationWarning ref={input} aria-label="Global search" value={q} onChange={(e) => setQ(e.target.value)} className="field h-9 border-transparent bg-field/70 pl-9 pr-16 shadow-none hover:border-line focus:bg-input" placeholder="Search servers, channels, users, or messages…" />
        <kbd className="kbd pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 sm:inline-flex">{mac ? "⌘ K" : "Ctrl K"}</kbd>
      </form>
      <div className="ml-auto flex items-center gap-1 sm:gap-1.5">
        <span className="mr-1.5 hidden items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-1 text-xs text-muted sm:flex" role="status" title="Updates are pushed as message pages are saved. Reconnecting automatically when needed."><span className={cn("h-1.5 w-1.5 rounded-full", live === "live" ? "bg-ok" : "animate-pulse bg-warn")} />{live === "live" ? "Live" : live === "reconnecting" ? "Reconnecting" : "Connecting"}</span>
        <button aria-label={dark ? "Switch to light theme" : "Switch to dark theme"} title={dark ? "Light theme" : "Dark theme"} onClick={() => update({ theme: dark ? "light" : "dark" })} className="hidden h-9 w-9 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-fg sm:flex">
          {dark ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
        </button>
        <div className="relative" ref={wrap}>
          <button aria-label={`Notifications (${unread} unread)`} aria-expanded={open} onClick={() => { if (!open) void refreshNotifications(); setOpen(!open); }} className={cn("relative flex h-9 w-9 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-fg", open && "bg-hover text-fg")}>
            <Bell className="h-[18px] w-[18px]" />
            {unread > 0 && <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-brand ring-2 ring-bg" />}
          </button>
          {open && <NotificationPanel items={items} unread={unread} onRead={(notes) => void markRead(notes)} nextCursor={nextCursor} onLoadMore={() => void loadMore()} loadingMore={loadingMore} error={notificationError} desktop={desktop} onDesktop={() => void toggleDesktop()} />}
        </div>
        <DropdownMenu
          label="Appearance"
          trigger={
            <button aria-label="Workspace menu" className="ml-0.5 flex items-center gap-2 rounded-full p-0.5 transition-colors hover:bg-hover md:rounded-lg md:py-1 md:pl-1 md:pr-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand/15 text-[13px] font-semibold text-brand">{settings.workspaceName[0]}</span>
              <span className="hidden text-left md:block">
                <span className="block max-w-[140px] truncate text-[13px] font-medium leading-tight">{settings.workspaceName}</span>
                <span className="block text-2xs leading-tight text-subtle">Private workspace</span>
              </span>
            </button>
          }
          items={[
            { label: "Light mode", onSelect: () => update({ theme: "light" }), icon: <Sun /> },
            { label: "Dark mode", onSelect: () => update({ theme: "dark" }), icon: <Moon /> },
            { label: "System default", onSelect: () => update({ theme: "system" }), icon: <Monitor /> },
            { label: "Workspace settings", onSelect: () => router.push("/settings"), icon: <Settings />, separatorBefore: true },
          ]}
        />
      </div>
    </header>
  );
}
