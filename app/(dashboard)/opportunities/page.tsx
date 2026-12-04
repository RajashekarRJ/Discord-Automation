"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, BriefcaseBusiness, CircleDollarSign, ExternalLink, FileText, Hash, RefreshCw, TrendingUp } from "lucide-react";
import { api } from "@/lib/api";
import { useAsync } from "@/lib/use-async";
import { useOpportunities } from "@/lib/use-opportunities";
import { useApp } from "@/components/layout/providers";
import { AsyncBoundary, Avatar, EmptyState, PageHeader, SearchInput, Segmented } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/badges";
import { MessageContent } from "@/components/channels/message-content";
import { MessageProfile } from "@/components/channels/message-profile";
import { cn } from "@/lib/utils";
import type { Message, OpportunityKind } from "@/types";

const labels = { "paid-project": "Paid work", "revenue-project": "Revenue project" };
const excerpt = (text: string, title: string) => text.trim().startsWith(title) ? text.trim().slice(title.length).trim() : text.trim();
export default function OpportunitiesPage() {
  const { settings } = useApp();
  const [kind, setKind] = useState<"all" | OpportunityKind>("all"), [q, setQ] = useState(""), [search, setSearch] = useState(""), [serverId, setServerId] = useState("");
  const [selected, setSelected] = useState<string>(), [detailOpen, setDetailOpen] = useState(false), [profile, setProfile] = useState<Message | null>(null);
  const servers = useAsync(api.getServers);
  const feed = useOpportunities(kind, search, serverId);
  const summary = feed.rows.find(row => row.id === selected) ?? feed.rows[0];
  type Original = Awaited<ReturnType<typeof api.getOpportunityOriginal>>["data"];
  const originals = useRef(new Map<string, { data: Original; expires: number }>());
  const originalKey = summary ? `${summary.channel.id}:${summary.message.providerMessageId}` : "";
  const ready = !!summary?.contentCached && Date.parse(summary.contentExpiresAt ?? "") > Date.now();
  const remembered = originals.current.get(originalKey);
  const stored = remembered && remembered.expires > Date.now() ? remembered.data : null;
  const original = useAsync(async () => {
    if (!summary || summary.source !== "forum" || ready) return { data: null, demo: false };
    const saved = originals.current.get(originalKey);
    if (saved && saved.expires > Date.now()) return { data: saved.data, demo: false };
    const response = await api.getOpportunityOriginal(summary.channel.id, summary.message.providerMessageId!);
    if (originals.current.size >= 100) originals.current.delete(originals.current.keys().next().value!);
    originals.current.set(originalKey, { data: response.data, expires: Date.parse(response.data.contentExpiresAt ?? "") || Date.now() + 60000 });
    return response;
  }, [originalKey, summary?.source, ready]);
  const item = summary && (stored && !ready ? { ...summary, ...stored } : summary);
  const needsOriginal = summary?.source === "forum" && !ready && !stored;
  useEffect(() => { if (serverId && servers.data && !servers.data.some(server => server.id === serverId)) setServerId(""); }, [serverId, servers.data]);
  useEffect(() => { const timer = setTimeout(() => setSearch(q.trim()), 300); return () => clearTimeout(timer); }, [q]);
  useEffect(() => { setProfile(null); }, [item?.id]);
  const date = (time: string) => new Date(time).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: settings.timeZone });
  async function refresh() {
    try { await api.refreshOpportunities(); } catch { /* Feed retry still reports any storage failure. */ } finally { feed.refresh(); servers.reload(); original.reload(); }
  }
  return <>
    <PageHeader title="Opportunities" subtitle="Paid work requests, paid services, and projects with stated revenue or profit terms."
      actions={<><Link href="/drafts" className="inline-flex items-center gap-2 px-2 py-2 text-xs text-muted hover:text-fg"><FileText className="h-4 w-4" />Saved replies</Link><Button onClick={refresh} loading={feed.refreshing}>{!feed.refreshing && <RefreshCw />}{feed.updatesAvailable ? "Show latest posts" : "Refresh"}</Button></>} />
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
      <Segmented value={kind} onChange={value => { setKind(value); setDetailOpen(false); }} options={[{ value: "all", label: "All opportunities" }, { value: "paid-project", label: "Paid work", icon: <BriefcaseBusiness /> }, { value: "revenue-project", label: "Revenue projects", icon: <TrendingUp /> }]} />
      <span className="text-xs text-subtle">All readable forum originals · channel messages from the last 24 hours</span>
    </div>
    {feed.discovery && <div role="status" className="border-b border-line py-3 text-xs text-muted">
      {feed.discovery.complete ? "Forum review up to date" : "Reviewing original posts"} · {feed.discovery.forumsCompleted}/{feed.discovery.forumsTotal} forums · {feed.discovery.postsChecked.toLocaleString()} post checks
      {feed.discovery.failedForums > 0 && <span className="ml-2 text-warn">{feed.discovery.failedForums} {feed.discovery.failedForums === 1 ? "forum" : "forums"} waiting to retry</span>}
      {feed.discovery.limitedForums > 0 && <span className="ml-2 text-warn">{feed.discovery.limitedForums} forums reached Discord’s search limit</span>}
      {feed.discovery.error && <span className="ml-2 text-warn">{feed.discovery.error}</span>}
    </div>}
    <div className="flex flex-wrap items-center gap-3 py-4">
      <SearchInput className="min-w-[200px] flex-1" value={q} onChange={setQ} placeholder="Search posts, skills, or authors…" />
      <select aria-label="Filter opportunities by server" value={serverId} onChange={event => { setServerId(event.target.value); setDetailOpen(false); }} className="field max-w-full sm:w-64"><option value="">All servers</option>{(servers.data ?? []).map(server => <option key={server.id} value={server.id}>{server.name}</option>)}</select>
    </div>
    {servers.error && <p role="status" className="mb-3 text-xs text-warn">Server filters could not load. <button type="button" className="underline" onClick={servers.reload}>Retry filters</button></p>}
    {feed.updatesAvailable && <p role="status" className="mb-3 text-xs text-brand">New scan activity is available. Show the latest posts when you’re ready; your current place is preserved.</p>}
    {feed.error && feed.rows.length > 0 && <p role="alert" className="mb-3 text-xs text-warn">{feed.error} <button type="button" className="underline" onClick={feed.refresh}>Retry</button></p>}
    <AsyncBoundary loading={feed.loading} error={feed.rows.length ? null : feed.error} onRetry={feed.refresh} rows={5}>
      <div className="grid min-h-[480px] border-y border-line lg:grid-cols-[minmax(300px,0.9fr)_minmax(0,1.3fr)]">
        <section aria-label="Opportunity posts" className={cn("min-w-0 lg:block lg:border-r lg:border-line", detailOpen && "hidden")}>
          <div className="flex items-center justify-between gap-3 border-b border-line px-1 py-3 text-xs text-subtle"><span>{feed.rows.length} {feed.discovery && !feed.discovery.complete ? "matches so far" : feed.hasMore ? "loaded" : feed.rows.length === 1 ? "matching post" : "matching posts"}</span>{feed.updatedAt && <span>Updated {date(feed.updatedAt)}</span>}</div>
          <div className="max-h-[75dvh] overflow-y-auto lg:max-h-[calc(100dvh-360px)]">
            {!feed.rows.length ? <EmptyState title="No matching opportunities" text={feed.hasMore ? "No matches in this page. Load earlier posts to continue." : "No verified matches yet. Results appear as original posts are checked; discovery progress is shown above."} /> : <ul className="divide-y divide-line/70">{feed.rows.map(row => <li key={row.id}>
              <button type="button" onClick={() => { setSelected(row.id); setDetailOpen(true); }} aria-current={item?.id === row.id ? "true" : undefined} className={cn("w-full border-l-2 px-4 py-4 text-left transition-colors", item?.id === row.id ? "border-brand bg-hover/50" : "border-transparent hover:bg-hover/40")}>
                <div className="mb-2 flex items-center gap-2 text-2xs text-subtle"><Avatar name={row.server.name} src={row.server.iconUrl} size={20} /><span className="min-w-0 flex-1 truncate">{row.server.name}</span><span className="shrink-0">{row.intent === "offering" ? "Paid services" : row.intent === "hiring" ? "Hiring" : labels[row.kind]}</span></div>
                <h2 className="break-words text-sm font-semibold leading-5">{row.title}</h2>
                {excerpt(row.message.text, row.title) && <p className="mt-1.5 line-clamp-2 whitespace-pre-line text-[13px] leading-relaxed text-muted">{excerpt(row.message.text, row.title)}</p>}
                <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs"><span className="inline-flex items-center gap-1.5 text-fg"><CircleDollarSign className="h-3.5 w-3.5 text-subtle" />{row.compensation}</span>{row.skills.slice(0, 3).map(skill => <span key={skill} className="text-subtle">{skill}</span>)}</div>
                <div className="mt-3 flex items-center gap-2 text-2xs text-subtle"><Avatar name={row.message.author} src={row.message.avatarUrl} size={22} /><span className="min-w-0 flex-1 truncate">{row.message.author}</span><time dateTime={row.message.time}>{date(row.message.time)}</time></div>
              </button>
            </li>)}</ul>}
            {feed.moreError && <p role="alert" className="px-4 py-3 text-xs text-warn">{feed.moreError}</p>}
            {feed.hasMore && <div className="flex justify-center py-5"><Button size="sm" loading={feed.loadingMore} disabled={feed.refreshing} onClick={() => void feed.loadMore()}>Load earlier posts</Button></div>}
          </div>
        </section>
        <section aria-label="Opportunity details" className={cn("min-w-0 lg:block", !detailOpen && "hidden")}>
          {!item ? <EmptyState title="Project details" text="Select a post to read the request and its payment terms." /> : <div className="max-h-[85dvh] overflow-y-auto p-5 sm:p-7 lg:max-h-[calc(100dvh-310px)]">
            <Button size="sm" variant="ghost" className="mb-4 lg:hidden" onClick={() => setDetailOpen(false)}><ArrowLeft />Back to opportunities</Button>
            <div className="flex flex-wrap items-center gap-2 text-xs text-subtle"><Avatar name={item.server.name} src={item.server.iconUrl} size={22} /><span>{item.server.name}</span><span>·</span><Hash className="h-3 w-3" /><span className="break-words">{item.channel.name}</span></div>
            <div className="mt-5 flex flex-wrap gap-2"><Pill tone={item.kind === "paid-project" ? "info" : "violet"}>{item.intent === "offering" ? "Paid services" : labels[item.kind]}</Pill>{item.skills.map(skill => <Pill key={skill}>{skill}</Pill>)}</div>
            <h2 className="mt-3 break-words text-xl font-semibold leading-7 tracking-tight">{item.title}</h2>
            <dl className="my-6 grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-2 border-y border-line py-4 text-sm"><dt className="text-muted">Payment as posted</dt><dd className="break-words font-medium">{item.compensation}</dd><dt className="text-muted">Why it matched</dt><dd className="text-muted">{item.reasons.join(" · ")}</dd></dl>
            <div className="mb-4 flex items-center gap-3"><button type="button" aria-label={`View ${item.message.author}'s profile`} onClick={() => setProfile(item.message)}><Avatar name={item.message.author} src={item.message.avatarUrl} size={36} /></button><div className="min-w-0"><button type="button" className="break-words text-sm font-semibold hover:underline" onClick={() => setProfile(item.message)}>{item.message.author}</button><time className="mt-0.5 block text-xs text-subtle" dateTime={item.message.time}>{date(item.message.time)}</time></div></div>
            {needsOriginal && original.loading ? <p role="status" className="py-5 text-sm text-muted">Loading this post for the first time…</p>
              : needsOriginal && original.error ? <p role="alert" className="py-5 text-sm text-warn">{original.error} <button type="button" className="underline" onClick={original.reload}>Retry original</button></p>
              : <><MessageContent message={item.message} guildId={item.server.providerGuildId} channels={[]} />
                {item.evidence.length > 0 && <div className="mt-5 border-l-2 border-line pl-4 text-sm text-muted"><p className="mb-2 text-xs font-medium">Payment / revenue wording in the post</p>{item.evidence.map((quote, index) => <blockquote key={index} className="mt-2 whitespace-pre-wrap">{quote}</blockquote>)}</div>}</>}
            {summary?.source === "forum" && <p className="mt-4 text-xs text-subtle">Reviewed posts are saved for 24 hours and refreshed in the background.</p>}
            <div className="mt-7 flex flex-wrap items-center gap-4 border-t border-line pt-5"><Link href={item.url} className="inline-flex items-center gap-1.5 text-sm font-medium text-brand hover:underline">View conversation<ArrowUpRight className="h-4 w-4" /></Link>{item.discordUrl && <a href={item.discordUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">Open in Discord<ExternalLink className="h-3.5 w-3.5" /></a>}</div>
          </div>}
        </section>
      </div>
    </AsyncBoundary>
    <MessageProfile message={profile} onClose={() => setProfile(null)} channelId={item?.channel.id ?? ""} serverName={item?.server.name} />
  </>;
}
