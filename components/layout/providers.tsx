"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { CircleCheck, Info, CircleX } from "lucide-react";
import { defaultSettings } from "@/lib/workspace-defaults";
import { api } from "@/lib/api";
import type { WorkspaceSettings } from "@/types";
import { LiveNotifications } from "./live-notifications";

type Toast = { id: number; text: string; tone: "ok" | "info" | "danger" };
interface Ctx {
  settings: WorkspaceSettings;
  update: (patch: Partial<WorkspaceSettings>) => void;
  saveSettings: (value: WorkspaceSettings) => Promise<void>;
  settingsLoaded: boolean;
  settingsError: string | null;
  reloadSettings: () => void;
  toast: (text: string, tone?: Toast["tone"]) => void;
}
const AppCtx = createContext<Ctx | null>(null);
export const useApp = () => {
  const c = useContext(AppCtx);
  if (!c) throw new Error("useApp must be inside <Providers>");
  return c;
};

const KEY = "communeai:ui";

export function Providers({ children }: { children: React.ReactNode }) {
  const [settings, setSettings] = useState<WorkspaceSettings>(defaultSettings);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const pathname = usePathname();
  const revision = useRef(0);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (pathname === "/login") { setSettingsLoaded(false); return; }
    let active = true;
    void api.getSettings().then(result => {
      if (!active) return;
      revision.current = result.revision;
      setSettings(current => ({ ...result.data, theme: current.theme, density: current.density, reducedMotion: current.reducedMotion }));
      setSettingsLoaded(true); setSettingsError(null);
    }).catch(error => { if (active) setSettingsError(error instanceof Error ? error.message : "Settings could not load."); });
    return () => { active = false; };
  }, [pathname === "/login", reload]);
  const saveSettings = useCallback(async (value: WorkspaceSettings) => {
    const result = await api.saveSettings(value, revision.current);
    revision.current = result.revision; setSettings(result.data); setSettingsLoaded(true); setSettingsError(null);
  }, []);

  // Only per-viewer UI conveniences (theme, density, motion) are kept in browser storage.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) setSettings((s) => ({ ...s, ...JSON.parse(raw) }));
    } catch { /* storage unavailable */ }
  }, []);

  useEffect(() => {
    const el = document.documentElement;
    // Switch every surface at once instead of letting each element animate its colours separately.
    if (el.dataset.theme !== settings.theme) { el.classList.add("theme-switching"); requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove("theme-switching"))); }
    el.dataset.theme = settings.theme;
    el.dataset.density = settings.density;
    el.dataset.motion = settings.reducedMotion ? "reduced" : "full";
    try {
      localStorage.setItem(KEY, JSON.stringify({ theme: settings.theme, density: settings.density, reducedMotion: settings.reducedMotion }));
    } catch { /* ignore */ }
  }, [settings.theme, settings.density, settings.reducedMotion]);

  const update = useCallback((patch: Partial<WorkspaceSettings>) => setSettings((s) => ({ ...s, ...patch })), []);
  const toast = useCallback((text: string, tone: Toast["tone"] = "ok") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3200);
  }, []);

  return (
    <AppCtx.Provider value={{ settings, update, toast, saveSettings, settingsLoaded, settingsError, reloadSettings: () => { setSettingsLoaded(false); setReload(value => value + 1); } }}>
      {children}
      {pathname !== "/login" && <LiveNotifications />}
      <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[min(380px,calc(100vw-2rem))] flex-col items-end gap-2" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} role={t.tone === "danger" ? "alert" : "status"} className="pointer-events-auto flex max-w-full animate-menu-in items-start gap-2.5 rounded-xl border border-line bg-card py-2.5 pl-3 pr-4 text-[13.5px] leading-snug text-fg shadow-pop">
            {t.tone === "ok" ? <CircleCheck className="mt-px h-4 w-4 shrink-0 text-ok" /> : t.tone === "danger" ? <CircleX className="mt-px h-4 w-4 shrink-0 text-danger" /> : <Info className="mt-px h-4 w-4 shrink-0 text-subtle" />}
            <span className="min-w-0 break-words">{t.text}</span>
          </div>
        ))}
      </div>
    </AppCtx.Provider>
  );
}
