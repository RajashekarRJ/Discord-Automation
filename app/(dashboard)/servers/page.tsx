"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowUpRight, Check, ChevronDown, ExternalLink, Folder, Hash, Layers, Lock, MessageSquare, RefreshCw, Server as ServerGlyph, Users, Volume2 } from "lucide-react";
import { api } from "@/lib/api";
import { useAsync } from "@/lib/use-async";
import { cn } from "@/lib/utils";
import { AsyncBoundary, Avatar, EmptyState, FilterDropdown, MetricCard, MetricStrip, PageHeader, SearchInput } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/badges";
import { Modal } from "@/components/ui/dialog";
import { ServerCard, ServerIcon } from "@/components/servers/server-card";

type MappedChannel = Awaited<ReturnType<typeof api.getServerStructure>>["data"][number];
const readableTypes = new Set([0, 5, 10, 11, 12]);
const browseTypes = new Set([...readableTypes, 15, 16]);
const channelType = (type: number) => ({ 0: "Text", 2: "Voice", 4: "Category", 5: "Announcements", 10: "Thread", 11: "Thread", 12: "Private thread", 13: "Stage", 15: "Forum", 16: "Media" }[type] ?? "Channel");
function mappedTime(value: string) {
  return Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "Not mapped yet";
}
function ChannelSymbol({ type, restricted }: { type: number; restricted?: boolean }) {
  const Icon = restricted ? Lock : type === 4 ? Folder : [2, 13].includes(type) ? Volume2 : [10, 11, 12, 15, 16].includes(type) ? MessageSquare : Hash;
  return <Icon className="h-4 w-4 shrink-0" />;
}

export default function ServersPage() {
  const router = useRouter();
  const accounts = useAsync(api.getAccounts);
  const servers = useAsync(api.getServers);
  const [accountId, setAccountId] = useState("all");
  const [accountQuery, setAccountQuery] = useState("");
  const [accountPicker, setAccountPicker] = useState(false);
  const [group, setGroup] = useState("All groups");
  const [filter, setFilter] = useState("All servers");
  const [sort, setSort] = useState("Name");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [showDetails, setShowDetails] = useState(false);
  const [channelQuery, setChannelQuery] = useState("");
  const [channelFilter, setChannelFilter] = useState("All types");
  const [allMembers, setAllMembers] = useState(false);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("q")) setQuery(params.get("q")!);
    if (params.get("account")) setAccountId(params.get("account")!);
  }, []);
  const catalog = servers.data ?? [];
  const accountById = new Map((accounts.data ?? []).map((account) => [account.id, account]));
  const selectedAccount = accountById.get(accountId);
  const groups = ["All groups", ...new Set(catalog.flatMap((server) => server.groups))];
  const list = useMemo(() => (servers.data ?? []).filter((server) => server.name.toLowerCase().includes(query.toLowerCase())
    && (accountId === "all" || (server.accountIds ?? [server.accountId]).includes(accountId))
    && (group === "All groups" || server.groups.includes(group))
    && (filter === "All servers" || (filter === "Shared servers" && (server.accountIds?.length ?? 1) > 1)
      || (filter === "Mapped" && server.status !== "not-scanned") || (filter === "Mapping pending" && server.status === "not-scanned")))
    .sort((a, b) => (sort === "Most channels" ? b.channels - a.channels : sort === "Recently mapped" ? (Date.parse(b.lastScanned) || 0) - (Date.parse(a.lastScanned) || 0) : 0) || a.name.localeCompare(b.name)),
    [servers.data, query, accountId, group, filter, sort]);
  const pages = Math.max(1, Math.ceil(list.length / 12));
  const currentPage = Math.min(page, pages - 1);
  const visible = list.slice(currentPage * 12, (currentPage + 1) * 12);
  const server = visible.find((entry) => entry.id === selectedId) ?? visible[0];
  const structure = useAsync(() => server ? api.getServerStructure(server.id) : Promise.resolve({ data: [], demo: false }), [server?.id]);
  const refresh = useCallback(() => { accounts.reload(); servers.reload(); structure.reload(); }, [accounts.reload, servers.reload, structure.reload]);
  useEffect(() => { const timer = setInterval(refresh, 30000); return () => clearInterval(timer); }, [refresh]);
  const members = server ? (server.accountIds ?? [server.accountId]).map((id) => accountById.get(id)).filter((account) => account !== undefined) : [];
  const readable = (structure.data ?? []).filter((channel) => readableTypes.has(channel.type) && !channel.restricted);
  const hasBrowsable = (structure.data ?? []).some(channel => browseTypes.has(channel.type) && !channel.restricted);
  const categoryById = new Map((structure.data ?? []).filter((channel) => channel.type === 4 && channel.providerChannelId).map((channel) => [channel.providerChannelId, channel.name]));
  const categoryName = (channel: MappedChannel) => channel.category || categoryById.get(channel.parentProviderChannelId ?? "") || (channel.type === 4 ? "Categories" : "Channels");
  const channels = (structure.data ?? []).filter((channel) => `${channel.name} ${categoryName(channel)}`.toLowerCase().includes(channelQuery.toLowerCase())
    && ((channelFilter === "All types" && channel.type !== 4) || (channelFilter === "Text" && [0, 5].includes(channel.type))
      || (channelFilter === "Voice" && [2, 13].includes(channel.type)) || (channelFilter === "Threads" && [10, 11, 12].includes(channel.type))
      || (channelFilter === "Forums" && [15, 16].includes(channel.type)) || (channelFilter === "Categories" && channel.type === 4)
      || (channelFilter === "Restricted" && channel.restricted)))
    .sort((a, b) => categoryName(a).localeCompare(categoryName(b)) || a.name.localeCompare(b.name));
  const categories = [...new Set(channels.map(categoryName))];
  function resetList() { setPage(0); setSelectedId(null); }
  function openChannel(channel: MappedChannel) {
    if (server && !channel.restricted && browseTypes.has(channel.type)) router.push(`/channels?server=${encodeURIComponent(server.id)}&channel=${encodeURIComponent(channel.id)}`);
  }

  return <>
    <PageHeader title="Servers" subtitle="Explore your communities, connected accounts, and mapped channels. Shared servers appear once."
      actions={<Button onClick={refresh}><RefreshCw />Refresh</Button>} />
    <MetricStrip className="grid-cols-2 xl:grid-cols-4">
      <MetricCard label="Unique servers" value={servers.data ? catalog.length : "—"} icon={<ServerGlyph />} />
      <MetricCard label="Mapped channels" value={servers.data ? catalog.reduce((sum, entry) => sum + entry.channels, 0).toLocaleString() : "—"} icon={<Hash />} />
      <MetricCard label="Shared servers" value={servers.data ? catalog.filter((entry) => (entry.accountIds?.length ?? 1) > 1).length : "—"} icon={<Layers />} tone="cyan" />
      <MetricCard label="Linked accounts" value={accounts.data?.length ?? "—"} icon={<Users />} tone="ok" />
    </MetricStrip>
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <SearchInput className="min-w-[200px] flex-1" value={query} onChange={(value) => { setQuery(value); resetList(); }} placeholder="Search servers…" />
      <Button aria-haspopup="dialog" className="font-normal" onClick={() => setAccountPicker(true)}>{selectedAccount ? <Avatar name={selectedAccount.alias} src={selectedAccount.avatarUrl} size={20} /> : <Users className="text-subtle" />}{selectedAccount?.alias ?? "All accounts"}<ChevronDown className="!h-3.5 !w-3.5 text-subtle" /></Button>
      <FilterDropdown label="Server filter" value={filter} onChange={(value) => { setFilter(value); resetList(); }} options={["All servers", "Mapped", "Mapping pending", "Shared servers"]} />
      {groups.length > 1 && <FilterDropdown label="Server group" value={group} onChange={(value) => { setGroup(value); resetList(); }} options={groups} />}
      <FilterDropdown label="Server sort" value={sort} onChange={(value) => { setSort(value); resetList(); }} options={["Name", "Most channels", "Recently mapped"]} />
      {(accountId !== "all" || query || filter !== "All servers" || group !== "All groups") && <Button size="sm" variant="ghost" onClick={() => { setAccountId("all"); setQuery(""); setFilter("All servers"); setGroup("All groups"); resetList(); }}>Reset filters</Button>}
    </div>
    <AsyncBoundary loading={servers.loading} error={servers.error} onRetry={servers.reload} rows={5}>
      {!list.length ? <EmptyState title={catalog.length ? "No servers match" : "No servers discovered yet"} text={catalog.length ? "Try a different account, search, or filter." : "Your first account scan will map the servers you can access."} /> : <div className="panel grid items-stretch overflow-hidden lg:grid-cols-[minmax(280px,0.75fr)_minmax(0,1.4fr)]">
        <section aria-label="Server list" className={cn("min-w-0 bg-surface/60 p-2 lg:block lg:border-r lg:border-line", showDetails && "hidden")}>
          <div className="flex items-center justify-between px-2.5 pb-2 pt-1.5 text-xs text-subtle"><span className="tabular-nums">{list.length} {list.length === 1 ? "server" : "servers"}</span><span>{accountId === "all" ? "Across all accounts" : "Filtered by account"}</span></div>
          <div className="max-h-[720px] space-y-px overflow-y-auto">{visible.map((entry) => <ServerCard key={entry.id} server={entry} accounts={(entry.accountIds ?? [entry.accountId]).map((id) => accountById.get(id)).filter((account) => account !== undefined)} selected={entry.id === server?.id} onSelect={() => { setSelectedId(entry.id); setShowDetails(true); setChannelQuery(""); setChannelFilter("All types"); setAllMembers(false); }} />)}</div>
          {pages > 1 && <div className="mt-2 flex items-center justify-between gap-2 border-t border-line/70 px-2 pt-3 text-xs text-muted"><span className="tabular-nums">{currentPage * 12 + 1}–{Math.min((currentPage + 1) * 12, list.length)} of {list.length}</span><div className="flex gap-1"><Button size="sm" disabled={currentPage === 0} onClick={() => { setPage(currentPage - 1); setSelectedId(null); }}>Previous</Button><Button size="sm" disabled={currentPage >= pages - 1} onClick={() => { setPage(currentPage + 1); setSelectedId(null); }}>Next</Button></div></div>}
        </section>
        {server && <section aria-label="Server details" className={cn("min-w-0 p-5 sm:p-7 lg:block", !showDetails && "hidden")}>
          <Button size="sm" variant="ghost" className="-ml-2 mb-4 lg:hidden" onClick={() => setShowDetails(false)}><ArrowLeft />Back to servers</Button>
          <div className="flex items-start gap-4"><ServerIcon server={server} size={56} /><div className="min-w-0 flex-1"><h2 className="break-words text-[20px] font-semibold leading-snug tracking-[-0.015em]">{server.name}</h2><div className="mt-2 flex flex-wrap items-center gap-2"><StatusBadge status={server.status} label={server.status === "not-scanned" ? "Mapping pending" : server.status === "flagged" ? "Flagged" : "Structure mapped"} /><span className="text-xs text-subtle">{server.members > 0 ? `${server.members.toLocaleString()} members · ` : ""}{(server.accountIds?.length ?? 1) > 1 ? `Shared by ${server.accountIds!.length} accounts` : "1 connected account"}</span></div></div></div>
          {server.description && <p className="mt-4 max-w-2xl text-sm leading-relaxed text-muted">{server.description}</p>}
          <div className="my-5 flex flex-wrap items-center gap-2"><Button size="sm" variant="primary" disabled={structure.loading || !hasBrowsable} onClick={() => router.push(`/channels?server=${encodeURIComponent(server.id)}`)}><MessageSquare />Browse messages</Button>
            {server.providerGuildId && /^\d{5,22}$/.test(server.providerGuildId) && <a className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-card px-2.5 text-[13px] font-medium text-fg shadow-soft transition-colors hover:bg-surface" href={`https://discord.com/channels/${server.providerGuildId}`} target="_blank" rel="noopener noreferrer">Open in Discord<ExternalLink className="h-3.5 w-3.5 text-subtle" /></a>}
            <span className="ml-auto text-xs text-subtle" title={server.lastScanned}>Last mapped: {mappedTime(server.lastScanned)}</span>
          </div>
          <dl className="mb-7 grid grid-cols-3 divide-x divide-line rounded-xl border border-line"><div className="px-4 py-3"><dt className="text-xs text-subtle">Mapped channels</dt><dd className="mt-1 text-xl font-medium tabular-nums">{server.channels.toLocaleString()}</dd></div><div className="px-4 py-3"><dt className="text-xs text-subtle">Readable text</dt><dd className="mt-1 text-xl font-medium tabular-nums">{structure.loading || structure.error ? "—" : readable.length.toLocaleString()}</dd></div><div className="px-4 py-3"><dt className="text-xs text-subtle">Connected accounts</dt><dd className="mt-1 text-xl font-medium tabular-nums">{server.accountIds?.length ?? 1}</dd></div></dl>
          <div className="mb-7"><div className="mb-3 flex items-center justify-between"><h3 className="text-sm font-semibold">Connected accounts</h3>{members.length > 4 && <Button size="sm" variant="ghost" onClick={() => setAllMembers(!allMembers)}>{allMembers ? "Show fewer" : `View all ${members.length}`}</Button>}</div>
            <AsyncBoundary loading={accounts.loading} error={accounts.error} onRetry={accounts.reload} rows={1}><div className="grid max-h-64 gap-3 overflow-y-auto sm:grid-cols-2">{members.slice(0, allMembers ? members.length : 4).map((account) => <div key={account.id} className="flex min-w-0 items-center gap-2.5"><Avatar name={account.alias} src={account.avatarUrl} color={account.color} size={30} /><div className="min-w-0"><div className="flex items-center gap-2 text-[13px] font-medium"><span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", ["online", "idle"].includes(account.status) ? "bg-ok" : "bg-subtle")} />{account.alias}</div><div className="mt-0.5 break-all text-xs text-subtle">{account.identifier}</div></div></div>)}</div></AsyncBoundary>
          </div>
          <div className="border-t border-line/70 pt-6"><div className="mb-3 flex items-center justify-between"><h3 className="text-sm font-semibold">Channel directory</h3><span className="text-xs tabular-nums text-subtle">{channels.length} shown</span></div><div className="mb-4 flex flex-wrap gap-2"><SearchInput className="min-w-[140px] flex-1" value={channelQuery} onChange={setChannelQuery} placeholder="Find a channel…" /><FilterDropdown label="Channel type" value={channelFilter} onChange={setChannelFilter} options={["All types", "Text", "Voice", "Threads", "Forums", "Categories", "Restricted"]} /></div>
            <AsyncBoundary loading={structure.loading} error={structure.error} onRetry={structure.reload} rows={3}>
              {!channels.length ? <EmptyState title="No matching channels" text={structure.data?.length ? "Try another channel name or type." : "Channels appear when this server's structure is mapped."} /> : <div className="max-h-[460px] space-y-4 overflow-y-auto pr-1">{categories.map((category) => <div key={category}><h4 className="eyebrow mb-1 flex items-center gap-2 px-2"><Folder className="h-3 w-3" />{category}<span className="tabular-nums">{channels.filter((channel) => categoryName(channel) === category).length}</span></h4><ul className="space-y-px">{channels.filter((channel) => categoryName(channel) === category).map((channel) => {
                const canRead = !channel.restricted && browseTypes.has(channel.type);
                return <li key={channel.id}><button disabled={!canRead} onClick={() => openChannel(channel)} className={cn("group flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-sm transition-colors [&>svg:first-child]:text-subtle", canRead ? "text-fg hover:bg-hover/70" : "cursor-default text-muted")} title={channel.restricted ? "This channel is inaccessible to the connected accounts." : undefined}><ChannelSymbol type={channel.type} restricted={channel.restricted} /><span className="min-w-0 flex-1 break-words">{channel.name}</span><span className={cn("shrink-0 text-xs", channel.restricted ? "text-warn" : "text-subtle")}>{channel.restricted ? "Restricted" : channelType(channel.type)}</span>{canRead && <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-subtle opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />}</button></li>;
              })}</ul></div>)}</div>}
            </AsyncBoundary>
          </div>
        </section>}
      </div>}
    </AsyncBoundary>
    <Modal open={accountPicker} onOpenChange={setAccountPicker} title="Filter by account" description="Find an account to see the servers it can access.">
      <SearchInput value={accountQuery} onChange={setAccountQuery} placeholder="Find a connected account…" />
      <button className="mt-3 flex w-full items-center justify-between rounded-lg px-2 py-2.5 text-left text-sm transition-colors hover:bg-hover/70" onClick={() => { setAccountId("all"); resetList(); setAccountPicker(false); }}><span className="flex items-center gap-3"><span className="flex h-8 w-8 items-center justify-center rounded-full bg-field"><Users className="h-4 w-4 text-muted" /></span>All accounts</span>{accountId === "all" && <Check className="h-4 w-4 text-brand" />}</button>
      <AsyncBoundary loading={accounts.loading} error={accounts.error} onRetry={accounts.reload} rows={3}><div className="mt-1 max-h-80 space-y-px overflow-y-auto">{(accounts.data ?? []).filter((account) => `${account.alias} ${account.identifier}`.toLowerCase().includes(accountQuery.toLowerCase())).map((account) => <button key={account.id} className="flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left transition-colors hover:bg-hover/70" onClick={() => { setAccountId(account.id); resetList(); setAccountPicker(false); }}><Avatar name={account.alias} src={account.avatarUrl} color={account.color} size={32} /><div className="min-w-0 flex-1"><div className="text-sm font-medium">{account.alias}</div><div className="break-all text-xs text-subtle">{account.identifier}</div></div><span className="text-xs tabular-nums text-subtle">{catalog.filter((entry) => (entry.accountIds ?? [entry.accountId]).includes(account.id)).length} servers</span>{accountId === account.id && <Check className="h-4 w-4 text-brand" />}</button>)}</div></AsyncBoundary>
    </Modal>
  </>;
}
