"use client";
import { Fragment, useEffect, useState } from "react";
import { Activity, ChevronDown, ChevronUp, Clock, History, ListChecks, Pause, Play, RefreshCw, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { useAsync } from "@/lib/use-async";
import { useScanJobs } from "@/lib/use-scan-jobs";
import { AsyncBoundary, Avatar, EmptyState, FilterDropdown, MetricCard, MetricStrip, PageHeader, SearchInput, SectionCard, Segmented } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/badges";
import { Switch } from "@/components/ui/switch";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useApp } from "@/components/layout/providers";
import { cn } from "@/lib/utils";
import type { Account, ScanJob } from "@/types";

const isCurrent = (job: ScanJob) => ["queued", "processing", "paused"].includes(job.status);
const timestamp = (value: string) => new Date(value).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export default function AutoScanPage() {
  const { toast } = useApp();
  const accounts = useAsync(api.getAccounts);
  const scans = useScanJobs(accounts.reload);
  const accountById = new Map((accounts.data ?? []).map((account) => [account.id, account]));
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [pending, setPending] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [accountQuery, setAccountQuery] = useState("");
  const [accountFilter, setAccountFilter] = useState("");
  const [status, setStatus] = useState("All statuses");
  const [view, setView] = useState<"current" | "history">("current");
  const [page, setPage] = useState(0);
  const [accountPage, setAccountPage] = useState(0);
  const [showAccounts, setShowAccounts] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [clearHistoryOpen, setClearHistoryOpen] = useState(false);
  useEffect(() => { setAccountFilter(new URLSearchParams(window.location.search).get("account") ?? ""); }, []);
  const current = scans.jobs.filter(isCurrent);
  const history = scans.jobs.filter((job) => !isCurrent(job));
  const filteredJobs = (view === "current" ? current : history).filter((job) => (!accountFilter || job.accountId === accountFilter)
    && job.account.toLowerCase().includes(query.toLowerCase()) && (status === "All statuses" || job.status === status.toLowerCase()))
    .sort((a, b) => view === "history" ? Date.parse(b.lastActivity) - Date.parse(a.lastActivity) : a.account.localeCompare(b.account) || a.id.localeCompare(b.id));
  const pages = Math.max(1, Math.ceil(filteredJobs.length / 25));
  const currentPage = Math.min(page, pages - 1);
  const visibleJobs = filteredJobs.slice(currentPage * 25, (currentPage + 1) * 25);
  const selectable = (accounts.data ?? []).filter((account) => account.status === "online" || account.status === "idle");
  const selectedAccounts = selectable.filter((account) => selected[account.id] ?? true);
  const automaticCount = selectable.filter((account) => account.autoScanEnabled ?? true).length;
  const matchingAccounts = selectable.filter((account) => `${account.alias} ${account.identifier}`.toLowerCase().includes(accountQuery.toLowerCase()));
  const accountPages = Math.max(1, Math.ceil(matchingAccounts.length / 8));
  const visibleAccountPage = Math.min(accountPage, accountPages - 1);
  const visibleAccounts = matchingAccounts.slice(visibleAccountPage * 8, (visibleAccountPage + 1) * 8);
  const allVisibleSelected = visibleAccounts.length > 0 && visibleAccounts.every((account) => selected[account.id] ?? true);

  async function toggleAutomatic(accountId: string, enabled: boolean) {
    if (pending.includes(accountId)) return;
    setPending((value) => [...value, accountId]);
    try { await api.setAutomaticScan(accountId, enabled); accounts.reload(); toast(enabled ? "Automatic incremental sync enabled" : "Automatic sync paused"); }
    catch (error) { toast(error instanceof Error ? error.message : "Could not update automatic sync.", "danger"); }
    finally { setPending((value) => value.filter((id) => id !== accountId)); }
  }
  async function start() {
    if (pending.includes("start") || !selectedAccounts.length) return;
    setPending((value) => [...value, "start"]);
    try {
      const result = await api.bulkAccounts(selectedAccounts.map((account) => account.id), "scan");
      toast(`${result.data.accepted} accounts queued${result.data.skipped ? ` · ${result.data.skipped} unavailable` : ""}`);
      setView("current"); setStatus("All statuses"); setPage(0);
      await scans.refresh();
    } catch (error) { toast(error instanceof Error ? error.message : "Could not queue scans.", "danger"); }
    finally { setPending((value) => value.filter((id) => id !== "start")); }
  }
  async function control(job: ScanJob, action: "pause" | "resume" | "cancel" | "retry") {
    if (pending.includes(job.id)) return;
    setPending((value) => [...value, job.id]);
    try {
      if (action === "retry") { if (job.accountId) await api.startScan(job.accountId); }
      else await api.controlScan(job.id, action);
      await scans.refresh();
      toast(action === "retry" ? "Scan queued" : `Scan ${action === "pause" ? "paused" : action === "resume" ? "resumed" : "cancelled"}`);
    } catch (error) { toast(error instanceof Error ? error.message : "Could not update this scan.", "danger"); }
    finally { setPending((value) => value.filter((id) => id !== job.id)); }
  }
  function nextSync(account: Account) {
    if (!(account.autoScanEnabled ?? true)) return "Paused";
    if (current.some((job) => job.accountId === account.id && job.status !== "paused")) return "After current scan";
    if (current.some((job) => job.accountId === account.id && job.status === "paused")) return "Paused";
    if (!account.topologyMappedAt) return "Initial scan pending";
    return account.nextScanAt ? timestamp(account.nextScanAt) : "Scheduled automatically";
  }

  return <>
    <PageHeader title="Auto Scan" subtitle="Follow current scans and review past runs. Each sync continues from its saved position."
      actions={<Button variant="primary" loading={pending.includes("start")} disabled={!selectedAccounts.length || accounts.loading || !!accounts.error} onClick={() => void start()}><Play />Scan selected ({selectedAccounts.length})</Button>} />
    <MetricStrip className="grid-cols-2 xl:grid-cols-4">
      <MetricCard label="Scanning now" value={current.filter((job) => job.status === "processing").length} icon={<Activity />} />
      <MetricCard label="Waiting" value={current.filter((job) => job.status === "queued").length} sub={`${current.filter((job) => job.status === "paused").length} paused`} icon={<ListChecks />} />
      <MetricCard label="Automatic sync" value={`${automaticCount} / ${selectable.length}`} sub="Connected accounts" icon={<RefreshCw />} tone="ok" />
      <MetricCard label="Message history" value="24 hours" sub="Older messages expire automatically" icon={<Clock />} tone="cyan" />
    </MetricStrip>
    <SectionCard title="Accounts" className="mb-10" action={<Button size="sm" variant="ghost" aria-expanded={showAccounts} aria-controls="scan-account-controls" onClick={() => setShowAccounts(!showAccounts)}>{showAccounts ? "Hide accounts" : "Choose accounts"}{showAccounts ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}</Button>}>
      <AsyncBoundary loading={accounts.loading} error={accounts.error} onRetry={accounts.reload}>
        {!selectable.length ? <EmptyState title="No connected accounts" text="Add or reconnect an account before scanning." /> : <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-line bg-surface px-4 py-3 text-sm"><span className="font-medium tabular-nums">{selectedAccounts.length} of {selectable.length} accounts selected</span><span className="text-xs text-subtle">Automatic sync checks for updates every minute.</span></div>
          {showAccounts && <div id="scan-account-controls" className="mt-4">
            <div className="mb-3 flex flex-wrap items-center gap-4"><SearchInput className="max-w-sm flex-1" value={accountQuery} onChange={(value) => { setAccountQuery(value); setAccountPage(0); }} placeholder="Find an account…" />
              <label className="flex cursor-pointer items-center gap-2.5 text-[13px] text-muted"><input type="checkbox" checked={allVisibleSelected} onChange={(event) => { const checked = event.target.checked; setSelected((value) => ({ ...value, ...Object.fromEntries(visibleAccounts.map((account) => [account.id, checked])) })); }} />Select this page</label>
            </div>
            <div className="panel overflow-x-auto px-1"><table className="tbl w-full min-w-[580px]" aria-label="Account scan settings"><thead><tr><th>Account</th><th>Automatic sync</th><th>Next sync</th></tr></thead><tbody>
              {visibleAccounts.map((account) => <tr key={account.id}><td><div className="flex items-center gap-3"><input type="checkbox" aria-label={`Include ${account.alias}`} checked={selected[account.id] ?? true} onChange={(event) => setSelected((value) => ({ ...value, [account.id]: event.target.checked }))} /><Avatar name={account.alias} src={account.avatarUrl} color={account.color} size={30} /><div><div className="font-medium">{account.alias}</div><div className="text-xs text-subtle">{account.identifier}</div></div></div></td>
                <td><div className="flex items-center gap-2"><Switch label={`Automatic sync for ${account.alias}`} checked={account.autoScanEnabled ?? true} disabled={pending.includes(account.id)} onCheckedChange={(checked) => void toggleAutomatic(account.id, checked)} /><span className="text-xs text-subtle">{(account.autoScanEnabled ?? true) ? "On" : "Off"}</span></div></td>
                <td className="text-xs tabular-nums text-muted">{nextSync(account)}</td></tr>)}
            </tbody></table></div>
            {!visibleAccounts.length && <p className="py-5 text-sm text-muted">No accounts match your search.</p>}
            {accountPages > 1 && <div className="mt-3 flex items-center justify-between text-xs text-muted"><span>{matchingAccounts.length} matching accounts</span><div className="flex items-center gap-2"><Button size="sm" disabled={visibleAccountPage === 0} onClick={() => setAccountPage(visibleAccountPage - 1)}>Previous accounts</Button><span>{visibleAccountPage + 1} / {accountPages}</span><Button size="sm" disabled={visibleAccountPage >= accountPages - 1} onClick={() => setAccountPage(visibleAccountPage + 1)}>Next accounts</Button></div></div>}
          </div>}
        </>}
      </AsyncBoundary>
    </SectionCard>
    <section aria-label="Scan activity">
      <Segmented value={view} onChange={(value) => { setView(value); setStatus("All statuses"); setPage(0); setExpanded(null); }} options={[
        { value: "current", label: `Current scans (${current.length})`, icon: <Activity className="h-4 w-4" /> },
        { value: "history", label: `History (${history.length})`, icon: <History className="h-4 w-4" /> },
      ]} />
      <div className="my-4 flex flex-wrap items-center gap-2"><SearchInput className="max-w-sm flex-1" value={query} onChange={(value) => { setQuery(value); setPage(0); }} placeholder="Search scans by account…" /><FilterDropdown label="Scan status" value={status} onChange={(value) => { setStatus(value); setPage(0); }} options={view === "current" ? ["All statuses", "Queued", "Processing", "Paused"] : ["All statuses", "Completed", "Failed", "Restricted", "Cancelled"]} />{accountFilter && <Button size="sm" onClick={() => { setAccountFilter(""); setPage(0); }}>Show all accounts</Button>}<span className="ml-auto text-xs text-subtle">{view === "history" ? "Most recently updated first" : "Progress updates live"}</span>{view === "history" && <Button size="sm" variant="danger" disabled={!history.length || scans.loading || !!scans.error} onClick={() => setClearHistoryOpen(true)}><Trash2 />Clear history</Button>}</div>
      <AsyncBoundary loading={scans.loading} error={scans.error} onRetry={() => void scans.refresh()}>
        {!visibleJobs.length ? <div className="panel"><EmptyState title={view === "history" ? "No past scans" : "No current scans"} text={query || accountFilter || status !== "All statuses" ? "Try another account or status filter." : view === "history" ? "Finished scans will appear here." : "Automatic sync will start the next run when it is due."} /></div> : <div className="panel overflow-x-auto px-1">
          <table className="tbl w-full min-w-[780px]" aria-label={view === "history" ? "Scan history" : "Current scans"}>
            <thead><tr><th>Account</th><th>{view === "history" ? "Result" : "Status"}</th><th className="text-right">New messages</th><th>Last update</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{visibleJobs.map((job) => <Fragment key={job.id}>
              <tr data-scan-job={job.id}>
                <td><ScanAccount job={job} account={job.accountId ? accountById.get(job.accountId) : undefined} /></td>
                <td className="min-w-[170px]"><div className="flex items-center justify-between gap-3"><StatusBadge status={job.status} />{view === "current" && <span className="text-xs font-medium tabular-nums text-muted">{job.progress}%</span>}</div>
                  {view === "current" && <div className="mt-2 h-1 overflow-hidden rounded-full bg-track" role="progressbar" aria-label={`${job.account} scan progress`} aria-valuenow={job.progress} aria-valuemin={0} aria-valuemax={100}><div className={cn("h-full rounded-full transition-[width] duration-500", job.status === "paused" ? "bg-warn" : "bg-brand")} style={{ width: `${Math.max(0, Math.min(100, job.progress))}%` }} /></div>}</td>
                <td className="text-right font-medium tabular-nums">{(job.messages ?? 0).toLocaleString()}</td>
                <td className="whitespace-nowrap text-xs text-muted"><time dateTime={job.lastActivity} title={new Date(job.lastActivity).toLocaleString()}>{timestamp(job.lastActivity)}</time></td>
                <td><div className="flex items-center justify-end gap-1">
                  {["queued", "processing"].includes(job.status) && <Button size="sm" disabled={pending.includes(job.id)} onClick={() => void control(job, "pause")}><Pause />Pause</Button>}
                  {job.status === "paused" && <Button size="sm" disabled={pending.includes(job.id)} onClick={() => void control(job, "resume")}><Play />Resume</Button>}
                  {isCurrent(job) && <Button size="sm" variant="ghost" disabled={pending.includes(job.id)} onClick={() => void control(job, "cancel")}>Cancel</Button>}
                  {["failed", "cancelled", "restricted"].includes(job.status) && <Button size="sm" disabled={pending.includes(job.id) || !job.accountId} onClick={() => void control(job, "retry")}>Retry</Button>}
                  <Button size="sm" variant="ghost" aria-label={`Details for ${job.account} scan ${job.id}`} aria-expanded={expanded === job.id} aria-controls={`scan-details-${job.id}`} onClick={() => setExpanded(expanded === job.id ? null : job.id)}>Details{expanded === job.id ? <ChevronUp /> : <ChevronDown />}</Button>
                </div></td>
              </tr>
              {expanded === job.id && <tr className="!border-t-0 hover:!bg-transparent"><td colSpan={5} className="!pb-5 !pt-1"><ScanDetails job={job} /></td></tr>}
            </Fragment>)}</tbody>
          </table>
        </div>}
        {filteredJobs.length > 0 && <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-muted"><span className="tabular-nums">{currentPage * 25 + 1}–{Math.min((currentPage + 1) * 25, filteredJobs.length)} of {filteredJobs.length} {view === "history" ? "loaded past runs" : "current scans"}</span>{pages > 1 && <div className="flex items-center gap-2"><Button size="sm" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous</Button><span>{currentPage + 1} / {pages}</span><Button size="sm" disabled={currentPage >= pages - 1} onClick={() => setPage(currentPage + 1)}>Next</Button></div>}</div>}
      </AsyncBoundary>
    </section>
    <ConfirmDialog open={clearHistoryOpen} onOpenChange={setClearHistoryOpen} title="Clear scan history?" confirmLabel="Clear history" destructive
      description="Permanently remove all completed, failed, restricted, and cancelled scan records across every account, including runs hidden by filters. Current scans, saved scan positions, and stored messages are kept."
      onConfirm={async () => {
        const result = await api.clearScanHistory();
        scans.historyCleared(result.data.before);
        setExpanded(null); setPage(0);
        toast(`${result.data.removed} past scan${result.data.removed === 1 ? "" : "s"} removed`);
      }} />
  </>;
}

function ScanAccount({ job, account }: { job: ScanJob; account?: Account }) {
  return <div className="flex items-center gap-3" title={account?.identifier}>
    <Avatar name={account?.alias ?? job.account} src={account?.avatarUrl} color={account?.color} size={32} />
    <div className="min-w-0"><div className="font-medium">{account?.alias ?? job.account}</div><div className="mt-0.5 text-xs text-subtle">{job.automatic ? "Automatic" : "Manual"} · {job.phase === "mapping" ? "Structure mapping" : "Message sync"}</div></div>
  </div>;
}

function ScanDetails({ job }: { job: ScanJob }) {
  return <div id={`scan-details-${job.id}`} className="rounded-lg border border-line bg-surface px-4 py-3.5">
    {job.error && <p role="alert" className={cn("mb-3 text-sm", job.status === "restricted" ? "text-warn" : "text-danger")}>{job.error}</p>}
    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-xs sm:grid-cols-3 xl:grid-cols-6">
      {[["Servers", job.servers ?? 0], ["Channels mapped", job.mappedChannels ?? 0], ["History requests", job.historyRequests ?? "Not recorded"],
        ["Unchanged channels", job.alreadyScanned ?? 0], ["Restricted resources", job.skipped ?? 0], ["Continuing next run", job.backlog ?? 0]].map(([label, value]) => <div key={label}><dt className="text-subtle">{label}</dt><dd className={cn("mt-1 text-sm font-medium tabular-nums", label === "Restricted resources" && Number(value) > 0 && "text-warn")}>{typeof value === "number" ? value.toLocaleString() : value}</dd></div>)}
    </dl>
    {isCurrent(job) && <p className="mt-3 break-words text-xs text-muted">{job.server}</p>}
    {job.historyRequests === 0 && !!job.alreadyScanned && ["completed", "restricted"].includes(job.status) && <p className="mt-3 text-xs text-muted">No new messages. Saved positions were retained.</p>}
    {job.windowStartAt && job.windowEndAt && <p className="mt-3 text-xs text-muted">Message window: {timestamp(job.windowStartAt)} – {timestamp(job.windowEndAt)}</p>}
  </div>;
}
