"use client";
import { useEffect, useState } from "react";
import { Bell, Check, Database, Info, Monitor, Moon, Settings as Cog, ShieldCheck, Sparkles, Sun, Search, LogOut } from "lucide-react";
import type { WorkspaceSettings } from "@/types";
import { cn } from "@/lib/utils";
import { api } from "@/lib/api";
import { PageHeader, Field, FilterDropdown, Chip, Notice } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { SettingsSection, ToggleRow } from "@/components/settings/settings-section";
import { useApp } from "@/components/layout/providers";
import { useAsync } from "@/lib/use-async";
import { DESKTOP_ALERTS_KEY } from "@/components/layout/live-notifications";

type Tab = "general" | "scanning" | "notifications" | "privacy" | "data" | "ai" | "appearance";

function KeywordInput({ label, value, onChange }: { label: string; value: string[]; onChange: (v: string[]) => void }) {
  const [t, setT] = useState("");
  return (
    <div>
      <div className="mb-1.5 text-[13px] font-medium">{label}</div>
      <div className="flex min-h-9 flex-wrap items-center gap-1.5 rounded-lg border border-line bg-input px-2 py-1.5 shadow-soft transition-[border-color,box-shadow] focus-within:border-brand/60 focus-within:ring-[3px] focus-within:ring-brand/15">
        {value.map((k) => <Chip key={k} onRemove={() => onChange(value.filter((x) => x !== k))}>{k}</Chip>)}
        <input aria-label={`Add ${label}`} className="min-w-[100px] flex-1 bg-transparent text-sm outline-none" placeholder="Add keyword…" value={t} onChange={(e) => setT(e.target.value)}
          onKeyDown={(e) => { if ((e.key === "Enter" || e.key === ",") && t.trim()) { e.preventDefault(); onChange([...new Set([...value, t.trim().toLowerCase()])]); setT(""); } }} />
      </div>
      <p className="mt-1.5 text-xs text-subtle">Press Enter to add.</p>
    </div>
  );
}

export default function SettingsPage() {
  const { settings: s, update, toast, saveSettings, settingsLoaded, settingsError, reloadSettings } = useApp();
  const [tab, setTab] = useState<Tab>("general");
  const [draft, setDraft] = useState<WorkspaceSettings>(s);
  // Appearance is applied immediately and restored from browser storage after mount, so mirror it rather than keeping the first-render default.
  useEffect(() => { setDraft((d) => ({ ...d, theme: s.theme, density: s.density, reducedMotion: s.reducedMotion })); }, [s.theme, s.density, s.reducedMotion]);
  const [clear, setClear] = useState(false);
  const sessions = useAsync(api.getSessions);
  const accounts = useAsync(api.getAccounts);
  const ai = useAsync(api.getAIStatus);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (settingsLoaded) setDraft(s); }, [settingsLoaded]);
  const set = (p: Partial<WorkspaceSettings>) => setDraft((d) => ({ ...d, ...p }));
  const save = async () => {
    setSaving(true);
    try { await saveSettings(draft); toast("Workspace settings saved"); }
    catch (error) { toast(error instanceof Error ? error.message : "Settings could not save", "danger"); }
    finally { setSaving(false); }
  };
  async function desktop(enabled: boolean) {
    if (enabled && (!("Notification" in window) || await Notification.requestPermission() !== "granted")) { toast("Desktop permission was not granted", "info"); return; }
    localStorage.setItem(DESKTOP_ALERTS_KEY, String(enabled)); set({ notifications: { ...draft.notifications, desktop: enabled } });
  }
  const sel = (label: string, key: keyof WorkspaceSettings, options: string[]) => key === "retentionMessages" || key === "retentionAnalytics" ? (
    <Field label={label} hint="Messages are deleted automatically 24 hours after they were sent."><input className="field" aria-label={label} value="24 hours" readOnly disabled /></Field>
  ) : key === "aiProvider" ? (
    <Field label={label} hint={ai.error ?? (ai.data?.configured ? `Configured · ${ai.data.model}` : "Set OPENROUTER_API_KEY in the backend environment to enable generation.")}><input className="field" aria-label={label} value="OpenRouter" readOnly /></Field>
  ) : key === "language" ? (
    <Field label={label} hint="The interface is currently available in English. AI replies support additional languages."><input className="field" aria-label={label} value="English" readOnly /></Field>
  ) : (
    <Field label={label}><FilterDropdown className="w-full" label={label} value={draft[key] as string} onChange={(v) => set({ [key]: v } as Partial<WorkspaceSettings>)} options={key === "timeZone" ? ["UTC", "Asia/Tokyo", "Asia/Kolkata", "America/New_York", "America/Los_Angeles", "Europe/London", "Europe/Paris"] : key === "concurrentJobs" ? [...new Set(["1", "3", "5", "8", "10", "16", "32", draft.concurrentJobs])] : options} /></Field>
  );
  const tabs = [
    { value: "general", label: "General", icon: Cog }, { value: "scanning", label: "Scanning", icon: Search },
    { value: "notifications", label: "Notifications", icon: Bell }, { value: "privacy", label: "Privacy", icon: ShieldCheck },
    { value: "data", label: "Data Storage", icon: Database }, { value: "ai", label: "AI", icon: Sparkles },
    { value: "appearance", label: "Appearance", icon: Monitor },
  ] as const;
  const slider = (l: string, k: "scamThreshold" | "userThreshold") => (
    <label key={k} className="flex flex-wrap items-center gap-x-5 gap-y-2 py-2.5 text-sm"><span className="w-52">{l}</span>
      <input type="range" min={0} max={100} className="min-w-[160px] flex-1 cursor-pointer" value={draft[k]} onChange={(e) => set({ [k]: +e.target.value })} /><span className="w-10 rounded-md border border-line bg-card py-0.5 text-center text-[13px] tabular-nums">{draft[k]}</span></label>
  );
  const localNote = <Notice icon={<Info />} className="mb-8">Workspace settings are stored in MongoDB. Scan settings apply to new work without resetting saved progress. Keywords filter recommended conversations; message indexing retains all readable history from the last 24 hours.</Notice>;

  return (
    <>
      <PageHeader title="Settings" subtitle="Customize how OrbitSentry works for your communities: scanning, notifications, privacy, and appearance."
        actions={<><Button disabled={saving} onClick={() => { if (JSON.stringify(draft) === JSON.stringify(s) || window.confirm("Reload saved settings and discard unsaved changes?")) reloadSettings(); }}>Reload</Button><Button variant="primary" loading={saving} disabled={!settingsLoaded || !draft.workspaceName.trim()} onClick={() => void save()}>Save changes</Button></>} />
      {settingsError && <Notice tone="warn" className="mb-4">{settingsError} <button className="underline" onClick={reloadSettings}>Reload settings</button></Notice>}

      <div className="grid gap-8 lg:grid-cols-[200px_minmax(0,1fr)] lg:gap-12">
        <nav aria-label="Settings categories" className="-mx-4 overflow-x-auto px-4 lg:mx-0 lg:overflow-visible lg:px-0">
          <div role="tablist" aria-orientation="vertical" className="flex gap-1 border-b border-line pb-2 lg:sticky lg:top-0 lg:flex-col lg:gap-px lg:border-b-0 lg:pb-0">
            {tabs.map(({ value, label, icon: I }) => (
              <button key={value} role="tab" aria-selected={tab === value} onClick={() => setTab(value)}
                className={cn("flex h-9 shrink-0 items-center gap-2.5 whitespace-nowrap rounded-lg px-3 text-sm transition-colors", tab === value ? "bg-hover font-medium text-fg" : "text-muted hover:bg-hover/60 hover:text-fg")}>
                <I className={cn("h-4 w-4", tab === value ? "text-fg" : "text-subtle")} strokeWidth={1.75} />{label}
              </button>
            ))}
          </div>
        </nav>

        <fieldset disabled={!settingsLoaded || saving} className="min-w-0 max-w-3xl">
          {tab !== "appearance" && localNote}

          {tab === "general" && <>
            <SettingsSection title="Workspace" description="Your workspace profile and general preferences.">
              <div className="grid gap-4 md:grid-cols-2">
                <Field label="Workspace name" error={draft.workspaceName.trim() ? undefined : "Workspace name is required."}><input className="field" value={draft.workspaceName} onChange={(e) => set({ workspaceName: e.target.value })} /></Field>
                {sel("Organization type", "orgType", ["Community Team", "Agency", "Individual"])}
                {sel("Default view", "defaultPage", ["Overview Dashboard", "Accounts", "Auto Scan", "Scam Watch"])}
                {sel("Time zone", "timeZone", ["(UTC-8) Pacific Time", "(UTC-5) Eastern Time", "(UTC+0) UTC", "(UTC+1) Central European", "(UTC+5:30) India"])}
                {sel("Language", "language", ["English", "Spanish", "French", "German"])}
              </div>
            </SettingsSection>
            <SettingsSection title="Quick settings" description="Essential controls for your OrbitSentry experience.">
              <ToggleRow label="Show desktop notifications" description="Get notified while a signed-in page is open." checked={draft.notifications.desktop} onChange={(v) => void desktop(v)} />
              <ToggleRow label="Automatic indexing" description="Index newly discovered accessible channels." checked={draft.autoIndex} onChange={(v) => set({ autoIndex: v })} />
              <ToggleRow label="Use community context" description="Include recent channel context in AI responses." checked={draft.useContext} onChange={(v) => set({ useContext: v })} />
              <ToggleRow label="Suggest follow-up questions" checked={draft.followUps} onChange={(v) => set({ followUps: v })} />
              <ToggleRow label="Reduced motion" description="Disable animations and transitions." checked={draft.reducedMotion} onChange={(v) => { set({ reducedMotion: v }); update({ reducedMotion: v }); }} />
            </SettingsSection>
            <SettingsSection title="Scanning" description="How and when OrbitSentry scans your communities.">
              <div className="grid gap-4 md:grid-cols-2">
                {sel("Scan interval", "scanInterval", ["1 minute", "5 minutes", "15 minutes", "1 hour"])}
                {sel("Concurrent scans", "concurrentJobs", ["1", "3", "5", "10"])}
              </div>
              <div className="mt-4"><KeywordInput label="Content filters (include keywords)" value={draft.includeKeywords} onChange={(v) => set({ includeKeywords: v })} /></div>
            </SettingsSection>
            <SettingsSection title="Alert thresholds" description="Sensitivity for scam detection and security alerts. Flags are signals for review.">
              {slider("Scam risk threshold", "scamThreshold")}
              {slider("Suspicious user threshold", "userThreshold")}
            </SettingsSection>
            <SettingsSection title="Data storage" description="Retention of stored data.">
              <div className="grid gap-4 md:grid-cols-2">{sel("Message retention", "retentionMessages", ["7 days", "30 days", "90 days", "Forever"])}{sel("Analytics retention", "retentionAnalytics", ["30 days", "90 days", "1 year", "Forever"])}</div>
            </SettingsSection>
            <SettingsSection title="AI preferences" description="Defaults for AI drafts.">
              <div className="grid gap-4 md:grid-cols-2">{sel("Reply style", "aiTone", ["Professional", "Friendly", "Short", "Technical"])}{sel("Response length", "aiLength", ["Short", "Medium", "Long"])}</div>
            </SettingsSection>
          </>}

          {tab === "scanning" && <>
            <SettingsSection title="Scanning" description="Configure how and when OrbitSentry scans your communities.">
              <div className="grid gap-4 md:grid-cols-2">
                {sel("Default scan interval", "scanInterval", ["1 minute", "5 minutes", "15 minutes", "1 hour"])}
                {sel("Maximum concurrent scanning jobs", "concurrentJobs", ["1", "3", "5", "10"])}
                <KeywordInput label="Included keywords" value={draft.includeKeywords} onChange={(v) => set({ includeKeywords: v })} />
                <KeywordInput label="Excluded keywords" value={draft.excludeKeywords} onChange={(v) => set({ excludeKeywords: v })} />
              </div>
              <div className="mt-4"><ToggleRow label="Automatic indexing" description="Index newly discovered accessible channels automatically." checked={draft.autoIndex} onChange={(v) => set({ autoIndex: v })} /></div>
              <Notice tone="warn" className="mt-4">Channels an account cannot read are skipped and shown as “Access Restricted”. They are never scanned.</Notice>
            </SettingsSection>
            <SettingsSection title="Alert thresholds" description="Sensitivity for flagging. Flags are signals for human review, not verdicts.">
              {slider("Scam risk threshold", "scamThreshold")}
              {slider("Suspicious user threshold", "userThreshold")}
            </SettingsSection>
            <p className="text-xs text-subtle">Account connections and scan jobs are managed on the Accounts and Auto Scan pages.</p>
          </>}

          {tab === "notifications" && (
            <SettingsSection title="Notifications" description="Choose which events notify you.">
              {([["scanComplete", "Scan completion"], ["opportunity", "New indexed messages"], ["syncFailed", "Failed synchronization"], ["desktop", "Desktop notifications"]] as const).map(([k, l]) => (
                <ToggleRow key={k} label={l} checked={draft.notifications[k]} onChange={(v) => k === "desktop" ? void desktop(v) : set({ notifications: { ...draft.notifications, [k]: v } })} />
              ))}
            </SettingsSection>
          )}

          {tab === "privacy" && <>
            <SettingsSection title="Privacy & security" description="Connection status and local application security.">
              <dl className="divide-y divide-line/70 rounded-xl border border-line text-sm">
                <div className="flex flex-wrap justify-between gap-2 px-4 py-3"><dt>Account connections</dt><dd className="text-muted">{accounts.error ?? (accounts.data ? `${accounts.data.length} connected identities` : "Loading…")}</dd></div>
                <div className="flex flex-wrap justify-between gap-2 px-4 py-3"><dt>Credentials &amp; session tokens</dt><dd className="text-muted">Never displayed in this interface</dd></div>
              </dl>
            </SettingsSection>
            <SettingsSection title="Active sessions" description="Signed-in sessions for your administrator identity. Revoking another session takes effect on its next request.">
              {sessions.error && <p role="alert" className="text-sm text-warn">{sessions.error} <button className="underline" onClick={sessions.reload}>Retry</button></p>}
              {sessions.loading ? <p className="text-sm text-muted">Loading sessions…</p> : <div className="divide-y divide-line/70 rounded border border-line">{(sessions.data ?? []).map((x) => (
                <div key={x.id} className="flex items-center justify-between gap-3 px-4 py-3"><div className="min-w-0"><div className="break-words text-sm font-medium">{x.current ? "This browser (current)" : x.agent}</div><div className="text-xs text-subtle">Created {x.createdAt ? new Date(x.createdAt).toLocaleString(undefined, { timeZone: draft.timeZone }) : "Unknown"} · {x.expiresAt ? `expires ${new Date(x.expiresAt).toLocaleString(undefined, { timeZone: draft.timeZone })}` : "Active"}</div></div>
                  {!x.current && <Button size="sm" onClick={async () => { try { await api.revokeSession(x.id); sessions.reload(); toast("Session signed out"); } catch (error) { toast(error instanceof Error ? error.message : "Could not revoke session", "danger"); } }}>Sign out</Button>}</div>
              ))}</div>}
              <div className="mt-4 flex flex-wrap gap-2"><Button onClick={() => void api.logout().catch(error => toast(error instanceof Error ? error.message : "Sign-out failed", "danger"))}><LogOut />Sign out</Button><Button onClick={() => setClear(true)}>Reset browser preferences</Button></div>
            </SettingsSection>
          </>}

          {tab === "data" && (
            <SettingsSection title="Data storage & retention" description="Control how long data is kept.">
              <div className="grid gap-4 md:grid-cols-2">
                {sel("Message data retention", "retentionMessages", ["7 days", "30 days", "90 days", "Forever"])}
                {sel("Analysis data retention", "retentionAnalytics", ["30 days", "90 days", "1 year", "Forever"])}
              </div>
              <p className="mt-5 text-sm text-muted">MongoDB deletes expired messages automatically. Review data is calculated from retained messages; saved drafts and your notes remain until you remove them.</p>
            </SettingsSection>
          )}

          {tab === "ai" && (
            <SettingsSection title="AI preferences" description="Configure the AI assistant. Replies are always drafts for manual review.">
              <div className="grid gap-4 md:grid-cols-2">
                {sel("AI provider", "aiProvider", ["Not configured", "OpenAI", "Anthropic"])}
                {sel("Response tone", "aiTone", ["Professional", "Friendly", "Short", "Technical"])}
                {sel("Response length", "aiLength", ["Short", "Medium", "Long"])}
                {sel("Default language", "aiLanguage", ["English", "Spanish", "French", "German"])}
              </div>
              <div className="mt-3">
                <ToggleRow label="Use community context" description="Include recent channel context in AI responses." checked={draft.useContext} onChange={(v) => set({ useContext: v })} />
                <ToggleRow label="Suggest follow-up questions" checked={draft.followUps} onChange={(v) => set({ followUps: v })} />
              </div>
            </SettingsSection>
          )}

          {tab === "appearance" && <>
            <SettingsSection title="Theme" description="Changes apply immediately and are remembered in this browser.">
              <div role="radiogroup" aria-label="Theme" className="grid gap-3 sm:grid-cols-3">
                {([["light", "Light", Sun], ["dark", "Dark", Moon], ["system", "System", Monitor]] as const).map(([v, l, I]) => (
                  <button key={v} role="radio" aria-checked={draft.theme === v} onClick={() => { set({ theme: v }); update({ theme: v }); }}
                    className={cn("group rounded-xl border p-2 text-left transition-colors", draft.theme === v ? "border-brand/60 ring-[3px] ring-brand/15" : "border-line hover:border-subtle/50")}>
                    <ThemePreview mode={v} />
                    <span className="mt-2.5 flex items-center gap-2 px-1 pb-0.5 text-sm"><I className="h-4 w-4 text-subtle" />{l}{draft.theme === v && <Check className="ml-auto h-4 w-4 text-brand" />}</span>
                  </button>
                ))}
              </div>
            </SettingsSection>
            <SettingsSection title="Interface density" description="Compact tightens table rows and lists so more fits on screen.">
              <div role="radiogroup" aria-label="Interface density" className="inline-flex rounded-lg border border-line bg-surface p-0.5">
                {(["comfortable", "compact"] as const).map((d) => (
                  <button key={d} role="radio" aria-checked={draft.density === d} onClick={() => { set({ density: d }); update({ density: d }); }}
                    className={cn("h-8 rounded-md px-4 text-sm capitalize transition-colors", draft.density === d ? "bg-card font-medium text-fg shadow-soft" : "text-muted hover:text-fg")}>{d}</button>
                ))}
              </div>
            </SettingsSection>
            <SettingsSection title="Motion">
              <ToggleRow label="Reduced motion" description="Disable animations and transitions throughout the app." checked={draft.reducedMotion} onChange={(v) => { set({ reducedMotion: v }); update({ reducedMotion: v }); }} />
            </SettingsSection>
          </>}
        </fieldset>
      </div>

      <ConfirmDialog open={clear} onOpenChange={setClear} title="Reset browser preferences?" description="Reset this browser’s theme, density, reduced-motion preference, and desktop alerts. Saved workspace data is kept." confirmLabel="Reset preferences"
        onConfirm={() => { localStorage.removeItem("communeai:ui"); localStorage.removeItem(DESKTOP_ALERTS_KEY); update({ theme: "light", density: "comfortable", reducedMotion: false }); set({ notifications: { ...draft.notifications, desktop: false } }); toast("Browser preferences reset", "info"); }} />
    </>
  );
}

/** Miniature of the app shell in each theme, drawn with fixed colours so every preview looks the same regardless of the active theme. */
function ThemePreview({ mode }: { mode: "light" | "dark" | "system" }) {
  const pane = (dark: boolean) => (
    <div className="flex h-full flex-1" style={{ background: dark ? "#262624" : "#FAF9F6" }}>
      <div className="w-1/4 space-y-1 p-1.5" style={{ background: dark ? "#1F1E1D" : "#F4F2ED" }}>
        {[0, 1, 2].map((i) => <div key={i} className="h-1 rounded-full" style={{ background: dark ? "#4A4844" : "#E2DED5", width: i ? "70%" : "90%" }} />)}
      </div>
      <div className="flex-1 space-y-1.5 p-2">
        <div className="h-1.5 w-1/2 rounded-full" style={{ background: dark ? "#ECE9E2" : "#292824", opacity: 0.8 }} />
        <div className="h-1 w-3/4 rounded-full" style={{ background: dark ? "#5A5853" : "#D9D4CA" }} />
        <div className="mt-2 h-3 w-8 rounded" style={{ background: dark ? "#D98060" : "#B45C3E" }} />
      </div>
    </div>
  );
  return (
    <div aria-hidden className="flex h-20 overflow-hidden rounded-lg border border-line">
      {mode === "system" ? <>{pane(false)}{pane(true)}</> : pane(mode === "dark")}
    </div>
  );
}

