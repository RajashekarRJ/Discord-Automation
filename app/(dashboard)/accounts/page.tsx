"use client";
import { useEffect, useMemo, useState } from "react";
import { Activity, AlertTriangle, Hash, Plus, Server, Users } from "lucide-react";
import { api } from "@/lib/api";
import { useAsync } from "@/lib/use-async";
import { useScanJobs } from "@/lib/use-scan-jobs";
import { accountsWithScanProgress } from "@/lib/account-scan-state";
import Link from "next/link";
import type { Account } from "@/types";
import { PageHeader, SectionCard, SearchInput, FilterDropdown, AsyncBoundary, EmptyState, MetricCard, MetricStrip, Avatar, Notice } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { StatusBadge } from "@/components/ui/badges";
import { AccountCard } from "@/components/accounts/account-card";
import { AddAccountPanel } from "@/components/accounts/add-account-panel";
import { useApp } from "@/components/layout/providers";

export default function AccountsPage() {
  const { toast } = useApp();
  const { data, setData, loading, error, reload } = useAsync(api.getAccounts);
  const catalog = useAsync(api.getServers);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("All statuses");
  const [group, setGroup] = useState("All groups");
  const [sort, setSort] = useState("Name");
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(25);
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkPending, setBulkPending] = useState(false);
  useEffect(() => { const search = new URLSearchParams(window.location.search).get("q"); if (search) setQ(search); }, []);
  const [add, setAdd] = useState(false);
  const [detail, setDetail] = useState<Account | null>(null);
  const [disconnect, setDisconnect] = useState<Account | null>(null);
  const [clear, setClear] = useState(false);
  const scans = useScanJobs(() => { reload(); catalog.reload(); });
  const [scanPending, setScanPending] = useState<string[]>([]);
  const accounts = useMemo(() => accountsWithScanProgress(data ?? [], scans.jobs), [data, scans.jobs]);
  const selectedAccount = accounts.find((account) => account.id === detail?.id) ?? detail;
  const jobByAccount = useMemo(() => { const result = new Map<string, (typeof scans.jobs)[number]>(); for (const job of scans.jobs) if (job.accountId && !result.has(job.accountId)) result.set(job.accountId, job); return result; }, [scans.jobs]);
  useEffect(() => { const present = new Set((data ?? []).map((account) => account.id)); setSelected((current) => { const next = current.filter((id) => present.has(id)); return next.length === current.length ? current : next; }); }, [data]);

  const list = useMemo(() => {
    let r = accounts.filter((a) => `${a.alias}${a.identifier}`.toLowerCase().includes(q.toLowerCase()));
    if (status === "Needs attention") r = r.filter((a) => a.issue || a.status === "error" || jobByAccount.get(a.id)?.status === "failed");
    else if (status === "Queued" || status === "Scanning" || status === "Paused") r = r.filter((a) => jobByAccount.get(a.id)?.status === (status === "Scanning" ? "processing" : status.toLowerCase()));
    else if (status !== "All statuses") r = r.filter((a) => a.status === status.toLowerCase());
    if (group !== "All groups") r = r.filter((a) => a.group === group);
    return [...r].sort((a, b) => sort === "Servers" ? b.servers - a.servers : sort === "Channels" ? b.channels - a.channels : sort === "Oldest sync" ? (Date.parse(a.lastSync) || 0) - (Date.parse(b.lastSync) || 0) : a.alias.localeCompare(b.alias));
  }, [accounts, q, status, group, sort, jobByAccount]);

  const pages = Math.max(1, Math.ceil(list.length / pageSize));
  const cur = Math.min(page, pages - 1);
  const view = list.slice(cur * pageSize, (cur + 1) * pageSize);
  const active = accounts.filter((a) => a.status === "online").length;
  const issues = accounts.filter((a) => a.status === "error" || a.security === "warning").length;
  async function bulk(action: "scan" | "pause" | "resume") {
    if (!selected.length || bulkPending) return;
    setBulkPending(true);
    try { const result = await api.bulkAccounts(selected, action); toast(`${result.data.accepted} accounts ${action === "scan" ? "queued" : action === "pause" ? "paused" : "resumed"}${result.data.skipped ? ` · ${result.data.skipped} unavailable` : ""}`); reload(); await scans.refresh(); }
    catch (error) { toast(error instanceof Error ? error.message : "Could not update these accounts.", "danger"); }
    finally { setBulkPending(false); }
  }

  const toggleScan = async (a: Account) => {
    if (scanPending.includes(a.id)) return;
    setScanPending((current) => [...current, a.id]);
    const job = scans.jobs.find((job) => job.accountId === a.id && ["queued", "processing", "paused"].includes(job.status));
    try {
      if (job) await api.controlScan(job.id, job.status === "paused" ? "resume" : "pause");
      else await api.startScan(a.id);
      toast(job ? job.status === "paused" ? `Resumed scan for ${a.alias}` : `Paused scan for ${a.alias}` : `Queued scan for ${a.alias}`);
      await scans.refresh();
    } catch (error) { toast(error instanceof Error ? error.message : "Could not start the scan.", "danger"); }
    finally { setScanPending((current) => current.filter((id) => id !== a.id)); }
  };

  return (
    <>
      <PageHeader title="Accounts" subtitle="Manage linked identities, account groups, and connection status."
        actions={<>{!!data?.length && <Button variant="ghost" className="text-danger hover:bg-danger/[0.06] hover:text-danger" onClick={() => setClear(true)}>Clear all accounts</Button>}<Button variant="primary" onClick={() => setAdd(true)}><Plus />Add Account</Button></>} />

      <MetricStrip className="grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Active Accounts" value={`${active} / ${data?.length ?? 0}`} icon={<Users className="h-5 w-5" />} />
        <MetricCard label="Unique Servers" value={catalog.data?.length ?? "—"} icon={<Server className="h-5 w-5" />} />
        <MetricCard label="Mapped Channels" value={catalog.data ? catalog.data.reduce((sum, server) => sum + server.channels, 0) : "—"} icon={<Hash className="h-5 w-5" />} tone="cyan" />
        <MetricCard label="Needs Attention" value={issues} icon={<AlertTriangle className="h-5 w-5" />} tone={issues ? "danger" : "brand"} />
      </MetricStrip>
      <SectionCard title={`All accounts · ${list.length}`} action={<span className="flex items-center gap-1.5 text-xs text-subtle"><span className="h-1.5 w-1.5 rounded-full bg-ok" />Progress updates live</span>}>
        <div className="mb-3 flex flex-wrap gap-2">
          <SearchInput className="min-w-[220px] flex-1" value={q} onChange={(value) => { setQ(value); setPage(0); }} placeholder="Search accounts…" />
          <FilterDropdown label="Status" value={status} onChange={(value) => { setStatus(value); setPage(0); }} options={["All statuses", "Needs attention", "Queued", "Scanning", "Paused", "Online", "Idle", "Offline", "Error"]} />
          <FilterDropdown label="Group" value={group} onChange={(value) => { setGroup(value); setPage(0); }} options={["All groups", ...new Set(accounts.map((account) => account.group))]} />
          <FilterDropdown label="Sort by" value={sort} onChange={setSort} options={["Name", "Servers", "Channels", "Oldest sync"]} />
          <FilterDropdown label="Accounts per page" value={String(pageSize)} onChange={(value) => { setPageSize(Number(value)); setPage(0); }} options={["25", "50", "100"]} />
        </div>
        <div className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 rounded-t-xl border border-b-0 border-line bg-surface px-4 py-2 text-[13px] text-muted">
          <label className="flex cursor-pointer items-center gap-2.5"><input type="checkbox" aria-label="Select visible accounts" checked={view.length > 0 && view.every((account) => selected.includes(account.id))} onChange={(event) => setSelected((current) => event.target.checked ? [...new Set([...current, ...view.map((account) => account.id)])] : current.filter((id) => !view.some((account) => account.id === id)))} />Select page</label>
          <span className="tabular-nums">{selected.length} selected</span><span className="h-4 w-px bg-line" aria-hidden />
          <Button size="sm" disabled={!selected.length || bulkPending} onClick={() => void bulk("scan")}>Scan selected</Button>
          <Button size="sm" disabled={!selected.length || bulkPending} onClick={() => void bulk("pause")}>Pause selected</Button>
          <Button size="sm" disabled={!selected.length || bulkPending} onClick={() => void bulk("resume")}>Resume selected</Button>
          {!!selected.length && <button onClick={() => setSelected([])} className="ml-auto rounded px-1 text-xs hover:text-fg">Clear selection</button>}
        </div>
        <div className="rounded-b-xl border border-line bg-card"><AsyncBoundary loading={loading && !data} error={error} onRetry={reload} rows={5}>
          {!view.length ? <EmptyState title={data?.length ? "No accounts match" : "No accounts connected"} text="Add an account or adjust your search and filters." /> : view.map((account) => {
            const job = jobByAccount.get(account.id);
            return <AccountCard key={account.id} account={account} variant="row" job={job} selected={selected.includes(account.id)} onSelect={() => setSelected((current) => current.includes(account.id) ? current.filter((id) => id !== account.id) : [...current, account.id])}
              scanning={!!job && ["queued", "processing"].includes(job.status)} scanPaused={job?.status === "paused"} scanPending={scanPending.includes(account.id)} onScan={() => void toggleScan(account)} onReconnect={() => setAdd(true)}
              menu={[{ label: "View details", onSelect: () => setDetail(account) }, { label: "View scan jobs", onSelect: () => { window.location.href = `/auto-scan?account=${encodeURIComponent(account.id)}`; } }, { label: "Disconnect", danger: true, onSelect: () => setDisconnect(account) }]} />;
          })}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line/70 px-4 py-3 text-xs text-muted">
            <span className="tabular-nums">{list.length ? cur * pageSize + 1 : 0}–{Math.min((cur + 1) * pageSize, list.length)} of {list.length} accounts</span>
            <div className="flex items-center gap-2"><Button size="sm" disabled={cur === 0} onClick={() => setPage(cur - 1)}>Previous</Button><span className="tabular-nums">Page {cur + 1} of {pages}</span><Button size="sm" disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)}>Next</Button></div>
          </div>
        </AsyncBoundary></div>
      </SectionCard>
      {scans.error && <p role="alert" className="mt-3 text-xs text-danger">{scans.error}</p>}
      <AddAccountPanel open={add} onOpenChange={setAdd} onAdded={(account) => {
        setData((current) => [account, ...(current ?? []).filter((existing) => existing.id !== account.id)]);
        setQ(""); setStatus("All statuses"); setGroup("All groups"); setPage(0);
        toast(`${account.alias} connected`);
        reload();
      }} />

      <Modal open={!!detail} onOpenChange={(o) => !o && setDetail(null)} title={selectedAccount ? `${selectedAccount.alias} ${selectedAccount.identifier}` : ""} description="Account overview" className="max-w-2xl"
        footer={selectedAccount && <><Button variant="danger" onClick={() => { setDisconnect(selectedAccount); setDetail(null); }}>Disconnect</Button>{selectedAccount.status === "offline" && <Button onClick={() => { setDetail(null); setAdd(true); }}>Reconnect</Button>}<Button onClick={() => setDetail(null)}>Close</Button></>}>
        {selectedAccount && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-3"><Avatar name={selectedAccount.alias} src={selectedAccount.avatarUrl} color={selectedAccount.color} size={48} /><StatusBadge status={selectedAccount.status} />{selectedAccount.status !== "offline" && <StatusBadge status={selectedAccount.security} />}<span className="text-sm text-muted">Group: {selectedAccount.group}</span></div>
            <div className="grid grid-cols-3 divide-x divide-line rounded-lg border border-line text-center">
              {[["Servers", selectedAccount?.servers], ["Channels", selectedAccount?.channels], ["Last sync", selectedAccount?.lastSync]].map(([l, v]) => <div key={l as string} className="min-w-0 px-2 py-3"><div className="truncate text-[17px] font-medium tabular-nums">{v}</div><div className="text-xs text-subtle">{l}</div></div>)}
            </div>
            {selectedAccount.status === "offline" || selectedAccount.status === "error" ? (
              <EmptyState variant="disconnected" title="Not connected" text={selectedAccount.issue ?? "This account is currently disconnected, so no servers or channels can be listed."} />
            ) : (
              <EmptyState title="Session verified" text="Use Scan Now to find available messages from the last 24 hours in active text channels." action={<Link href="/servers" className="link text-sm">Browse discovered servers</Link>} />
            )}
            {selectedAccount.issue && selectedAccount.status !== "offline" && <div role="alert"><Notice tone="warn">Connection error: {selectedAccount.issue}</Notice></div>}
          </div>
        )}
      </Modal>

      <ConfirmDialog open={!!disconnect} onOpenChange={(o) => !o && setDisconnect(null)} destructive confirmLabel="Disconnect"
        title={`Disconnect ${disconnect?.alias ?? ""}?`} description="This removes the account, its saved session, scan jobs, and indexed server/channel data from this workspace."
        onConfirm={async () => {
          if (!disconnect) return;
          const target = disconnect;
          const result = await api.disconnectAccount(target.id);
          setData((current) => (current ?? []).filter((account) => account.id !== result.data.id));
          await scans.refresh();
          toast(`${target.alias} removed`, "info");
        }} />
      <ConfirmDialog open={clear} onOpenChange={setClear} destructive confirmLabel="Clear all accounts" title="Clear all accounts?"
        description="This removes every saved account, session, scan job, and indexed server/channel record from this workspace."
        onConfirm={async () => {
          const result = await api.clearAccounts();
          setData([]); setDetail(null); setDisconnect(null);
          await scans.refresh();
          toast(`${result.data.removed} accounts removed`, "info");
        }} />
    </>
  );
}
