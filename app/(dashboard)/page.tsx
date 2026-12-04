"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight, Hash, Layers, MessageSquare, Play, RefreshCw, Server, Users } from "lucide-react";
import { api } from "@/lib/api";
import { useAsync } from "@/lib/use-async";
import { useScanJobs } from "@/lib/use-scan-jobs";
import { PageHeader, MetricCard, MetricStrip, SectionCard, AsyncBoundary, EmptyState, Avatar, SearchInput, FilterDropdown } from "@/components/ui/primitives";
import { StatusBadge } from "@/components/ui/badges";
import { Button } from "@/components/ui/button";
import { ActivityChart } from "@/components/analytics/activity-chart";
import { AccountProgress } from "@/components/accounts/account-progress";
import { DatabaseStorageUsage } from "@/components/analytics/database-storage";

export default function OverviewPage() {
  const accounts = useAsync(api.getAccounts);
  const overview = useAsync(api.getOverview);
  const fleet = useAsync(api.getFleetStatus);
  const storage = useAsync(api.getDatabaseStorage);
  const refresh = useCallback(() => { accounts.reload(); overview.reload(); fleet.reload(); storage.reload(); }, [accounts.reload, overview.reload, fleet.reload, storage.reload]);
  const scans = useScanJobs(refresh);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All accounts");
  useEffect(() => { const timer = setInterval(refresh, 30000); return () => clearInterval(timer); }, [refresh]);
  const jobs = useMemo(() => { const byId = new Map<string, (typeof scans.jobs)[number]>(); for (const job of scans.jobs) if (job.accountId && !byId.has(job.accountId)) byId.set(job.accountId, job); return byId; }, [scans.jobs]);
  const attention = (account: NonNullable<typeof accounts.data>[number]) => !!account.issue || account.status === "error" || jobs.get(account.id)?.status === "failed";
  const matches = (accounts.data ?? []).filter((account) => `${account.alias} ${account.identifier}`.toLowerCase().includes(query.toLowerCase()) &&
    (filter === "All accounts" || (filter === "Needs attention" && attention(account)) || (filter === "Queued" && jobs.get(account.id)?.status === "queued") || (filter === "Scanning" && jobs.get(account.id)?.status === "processing")))
    .sort((a, b) => Number(attention(b)) - Number(attention(a)) || a.alias.localeCompare(b.alias));
  const visible = matches.slice(0, 8);
  const metrics = overview.data?.metrics;
  const activity = overview.data?.activity.map((point) => ({ day: new Date(point.hour).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }), value: point.value })) ?? [];

  return <>
    <PageHeader title="Overview" subtitle="Live account activity and indexed messages from the last 24 hours."
      actions={<Button onClick={refresh}><RefreshCw />Refresh</Button>} />
    <AsyncBoundary loading={overview.loading && !overview.data} error={overview.error} onRetry={overview.reload} rows={1}>
      <MetricStrip className="grid-cols-2 md:grid-cols-4 2xl:grid-cols-7">
        <MetricCard label="Connected Accounts" value={metrics?.connectedAccounts ?? 0} icon={<Users className="h-5 w-5" />} />
        <MetricCard label="Unique Servers" value={metrics?.servers ?? 0} icon={<Server className="h-5 w-5" />} />
        <MetricCard label="Channels Accessible" value={metrics?.accessibleChannels ?? 0} icon={<Hash className="h-5 w-5" />} />
        <MetricCard label="Channels Indexed" value={metrics?.indexedChannels ?? 0} icon={<Layers className="h-5 w-5" />} />
        <MetricCard label="Messages Stored" value={(metrics?.messages ?? 0).toLocaleString()} sub="Last 24 hours" icon={<MessageSquare className="h-5 w-5" />} />
        <DatabaseStorageUsage data={storage.data} loading={storage.loading} error={storage.error} onRetry={storage.reload} />
        <MetricCard label="Active Scan Jobs" value={metrics?.activeJobs ?? 0} icon={<Play className="h-5 w-5" />} tone="ok" />
      </MetricStrip>
    </AsyncBoundary>
    <SectionCard title="Account activity" action={<Link href="/accounts" className="link inline-flex items-center gap-1 text-[13px]">Manage all {accounts.data?.length ?? 0} accounts<ArrowRight className="h-3.5 w-3.5" /></Link>}>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SearchInput className="min-w-[220px] flex-1" value={query} onChange={setQuery} placeholder="Find an account…" />
        <FilterDropdown label="Account activity filter" value={filter} onChange={setFilter} options={["All accounts", "Needs attention", "Queued", "Scanning"]} />
        {fleet.data && <span className="ml-auto text-xs tabular-nums text-subtle">{fleet.data.processing}/{fleet.data.workerLimit} workers busy · {fleet.data.queued} waiting{fleet.data.longestWaitingSeconds ? ` · oldest wait ${Math.floor(fleet.data.longestWaitingSeconds / 60)}m ${fleet.data.longestWaitingSeconds % 60}s` : ""}</span>}
      </div>
      <AsyncBoundary loading={accounts.loading && !accounts.data} error={accounts.error} onRetry={accounts.reload} rows={3}>
        {visible.length ? <div className="panel overflow-x-auto px-1"><table className="tbl w-full min-w-[700px]">
          <thead><tr><th>Account</th><th>Connection</th><th className="w-[260px]">Current scan</th><th>Last sync</th><th /></tr></thead>
          <tbody>{visible.map((account) => <tr key={account.id}>
            <td><div className="flex items-center gap-3"><Avatar name={account.alias} src={account.avatarUrl} size={28} /><div><div className="font-medium">{account.alias}</div><div className="text-xs text-subtle">{account.identifier}</div></div></div></td>
            <td><StatusBadge status={account.status} />{account.issue && <p className="mt-1 max-w-[140px] truncate text-[11px] text-warn" title={account.issue}>{account.issue}</p>}</td>
            <td><AccountProgress account={account.alias} job={jobs.get(account.id)} /></td>
            <td className="whitespace-nowrap text-xs tabular-nums text-muted">{account.lastSync === "Never" ? "Never" : new Date(account.lastSync).toLocaleTimeString()}</td>
            <td className="text-right"><Link href={`/accounts?q=${encodeURIComponent(account.alias)}`} className="rounded text-[13px] font-medium text-muted transition-colors hover:text-fg">Manage</Link></td>
          </tr>)}</tbody>
        </table></div> : <EmptyState title={accounts.data?.length ? "No accounts match" : "No accounts connected"} text="Add an account or adjust this search." />}
        <p className="mt-3 text-xs text-subtle">Showing {visible.length} of {matches.length} matching accounts. Notifications include updates from every account, even those not shown here.</p>
      </AsyncBoundary>
    </SectionCard>
    {scans.error && <p role="alert" className="mt-3 text-xs text-danger">{scans.error}</p>}
    <AsyncBoundary loading={overview.loading && !overview.data} error={overview.error} onRetry={overview.reload} rows={2}>
      <div className="mt-10 grid gap-x-10 gap-y-10 xl:grid-cols-[1.2fr_1fr_0.75fr]">
        <SectionCard title="Recent messages" action={<Link href="/channels" className="link text-[13px]">Browse channels</Link>}>
          {overview.data?.recentMessages.length ? <ul className="divide-y divide-line/70">{overview.data.recentMessages.map((message) => <li key={message.id} className="flex gap-3 py-3.5 first:pt-1">
            <Avatar name={message.author} src={message.avatarUrl} size={32} /><div className="min-w-0 flex-1"><div className="flex flex-wrap items-baseline gap-x-2"><span className="text-sm font-semibold">{message.author}</span><Link href={`/channels?server=${encodeURIComponent(message.serverId)}&channel=${encodeURIComponent(message.channelId)}`} className="text-xs text-subtle transition-colors hover:text-fg">{message.server} · #{message.channel}</Link></div><p className="mt-1 line-clamp-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-muted">{message.text || "Message content unavailable."}</p></div>
          </li>)}</ul> : <EmptyState title="No recent messages" text="Messages appear as account pages are saved, without waiting for a whole scan to finish." />}
        </SectionCard>
        <SectionCard title="Message activity" action={<span className="text-xs text-subtle">Last 24 hours</span>}>
          {metrics?.messages ? <ActivityChart data={activity} kind="area" height={210} compact /> : <EmptyState title="No activity yet" text="This chart uses the send times of stored messages." />}
          {overview.data && <p className="mt-3 text-xs text-subtle">Updated {new Date(overview.data.updatedAt).toLocaleTimeString()} · shared messages counted once.</p>}
        </SectionCard>
        <SectionCard title="Recently updated servers">
          <ul className="divide-y divide-line/70">{overview.data?.recentServers.map((server) => <li key={server.id} className="py-3 first:pt-1"><Link href={`/channels?server=${encodeURIComponent(server.id)}`} className="text-sm font-medium transition-colors hover:text-brand">{server.name}</Link><p className="mt-0.5 text-xs tabular-nums text-subtle">{server.channels} channels · {server.accounts} linked accounts</p></li>)}</ul>
          <Link href="/servers" className="link mt-4 inline-flex items-center gap-1 text-[13px]">Browse all servers<ArrowRight className="h-3.5 w-3.5" /></Link>
        </SectionCard>
      </div>
    </AsyncBoundary>
  </>;
}
