"use client";
import { useEffect, useState } from "react";
import { Download, FileBarChart2, Hash, MessageSquare, RefreshCw, ShieldAlert, Sparkles, Users } from "lucide-react";
import { api } from "@/lib/api";
import { useAsync } from "@/lib/use-async";
import { csvText, downloadText } from "@/lib/export";
import { PageHeader, MetricCard, MetricStrip, SectionCard, AsyncBoundary, EmptyState } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { RiskBadge } from "@/components/ui/badges";
import { DataTable } from "@/components/ui/data-table";
import { ActivityChart, PatternBars, Donut, DONUT_COLORS } from "@/components/analytics/activity-chart";
import { useApp } from "@/components/layout/providers";

const icons = [MessageSquare, Sparkles, ShieldAlert, Hash, Users];
export default function AnalyticsPage() {
  const { settings } = useApp();
  const [hours, setHours] = useState(24); const [account, setAccount] = useState(""); const [server, setServer] = useState("");
  const accounts = useAsync(api.getAccounts); const servers = useAsync(api.getServers);
  const { data, loading, error, reload } = useAsync(() => api.getAnalytics({ hours, accountId: account || undefined, serverId: server || undefined }), [hours, account, server]);
  useEffect(() => { const timer = setInterval(reload, 60000); return () => clearInterval(timer); }, [reload]);
  const chart = (values: { day: string; value: number }[]) => values.map(value => ({ ...value, day: new Date(value.day).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", timeZone: settings.timeZone }) }));
  const exportCsv = () => {
    if (!data) return;
    downloadText(csvText([["Hour (UTC)", "Retained messages", "Conversations to review"], ...data.messages.map((value, index) => [value.day, value.value, data.opportunities[index]?.value ?? 0])]), "orbitsentry-analytics.csv", "text/csv;charset=utf-8");
  };
  return <>
    <PageHeader title="Analytics" subtitle="Live statistics from readable, deduplicated messages in the retained 24-hour window."
      actions={<div className="flex flex-wrap gap-2 print:hidden"><Button onClick={reload}><RefreshCw />Refresh</Button><Button onClick={exportCsv} disabled={!data || loading}><Download />Export CSV</Button><Button disabled={!data || loading} onClick={() => window.print()}><FileBarChart2 />Print / Save PDF</Button></div>} />
    <div className="mb-6 flex flex-wrap items-center gap-2 print:hidden">
      <select aria-label="Date range" className="field w-auto" value={hours} onChange={event => setHours(Number(event.target.value))}>{[1, 6, 12, 24].map(value => <option value={value} key={value}>Last {value} {value === 1 ? "hour" : "hours"}</option>)}</select>
      <select aria-label="Account" className="field w-auto" value={account} onChange={event => setAccount(event.target.value)}><option value="">All accounts</option>{accounts.data?.map(item => <option key={item.id} value={item.id}>{item.alias} · {item.identifier}</option>)}</select>
      <select aria-label="Server" className="field max-w-xs" value={server} onChange={event => setServer(event.target.value)}><option value="">All servers</option>{servers.data?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
      {(accounts.error || servers.error) && <p role="alert" className="text-xs text-warn">Filters could not load. <button className="underline" onClick={() => { accounts.reload(); servers.reload(); }}>Retry</button></p>}
    </div>
    <AsyncBoundary loading={loading} error={error} onRetry={reload} rows={8}>{data && <div className="analytics-report">
      <p className="mb-6 text-xs text-subtle">{accounts.data?.find(item => item.id === account)?.alias ?? "All accounts"} · {servers.data?.find(item => item.id === server)?.name ?? "All servers"}<br />{data.windowStartAt && new Date(data.windowStartAt).toLocaleString(undefined, { timeZone: settings.timeZone })} – {data.updatedAt && new Date(data.updatedAt).toLocaleString(undefined, { timeZone: settings.timeZone })} · {settings.timeZone} · shared messages counted once</p>
      <MetricStrip className="grid-cols-2 md:grid-cols-3 xl:grid-cols-5">{data.kpis.map((item, index) => { const Icon = icons[index] ?? Hash; return <MetricCard key={item.label} label={item.label} value={item.value.toLocaleString()} icon={<Icon className="h-5 w-5" />} />; })}</MetricStrip>
      <div className="grid gap-10 xl:grid-cols-2">
        <SectionCard title="Retained messages by hour"><ActivityChart data={chart(data.messages)} kind="area" /></SectionCard>
        <SectionCard title="Detected text patterns">{data.patterns.length ? <PatternBars data={data.patterns} /> : <EmptyState title="No configured patterns matched" text="This does not establish that messages are safe." />}</SectionCard>
        <SectionCard title="Conversations to review"><ActivityChart data={chart(data.opportunities)} kind="area" color="3" /></SectionCard>
        <SectionCard title="Readable channel types"><div className="flex flex-wrap gap-6"><Donut data={data.channelTypes} center={<><div className="text-2xl tabular-nums">{data.channelTypes.reduce((sum, item) => sum + item.channels, 0)}</div><div className="text-xs text-subtle">Channels</div></>} /><table className="tbl flex-1"><thead><tr><th>Type</th><th>Share</th><th>Channels</th></tr></thead><tbody>{data.channelTypes.map((item, index) => <tr key={item.name}><td><span className="mr-2 inline-block h-2 w-2 rounded-full" style={{ background: DONUT_COLORS[index % DONUT_COLORS.length] }} />{item.name}</td><td>{item.value}%</td><td>{item.channels}</td></tr>)}</tbody></table></div></SectionCard>
      </div>
      <div className="mt-10 grid gap-10 xl:grid-cols-2"><SectionCard title="Servers with review signals"><DataTable rows={data.riskServers} emptyTitle="No rule-flagged servers" emptyText="No readable retained messages met the review threshold." columns={[
        { key: "server", header: "Server", cell: item => item.name }, { key: "level", header: "Review level", cell: item => <RiskBadge level={item.level} /> }, { key: "flags", header: "Flagged accounts", cell: item => item.flags },
      ]} /></SectionCard><SectionCard title="Retained-window summary"><ul className="divide-y divide-line">{data.weekly.map(item => <li key={item.title} className="py-3"><h3 className="text-sm font-medium">{item.title}</h3><p className="mt-1 text-sm text-muted">{item.text}</p></li>)}</ul></SectionCard></div>
    </div>}</AsyncBoundary>
    <style jsx global>{`@media print { body, main, main > div { height: auto !important; overflow: visible !important; } body > div, body > div > div { height: auto !important; overflow: visible !important; } body > div > div > header, nav, aside, [role="status"], button { display: none !important; } :root[data-theme] { --bg: #fff; --card: #fff; --surface: #fff; --fg: #111; --muted: #444; --subtle: #555; --line: #ccc; } .analytics-report svg text { fill: #444 !important; } .analytics-report { color: black; background: white; } .analytics-report section { break-inside: avoid; } }`}</style>
  </>;
}
