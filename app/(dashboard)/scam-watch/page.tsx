"use client";
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Download, FileText, Info, ShieldAlert, Users } from "lucide-react";
import { api } from "@/lib/api";
import { useAsync } from "@/lib/use-async";
import { riskLevel } from "@/lib/utils";
import type { ReviewStatus, SuspiciousAccount } from "@/types";
import { PageHeader, MetricCard, MetricStrip, SectionCard, SearchInput, FilterDropdown, AsyncBoundary, Avatar, Notice } from "@/components/ui/primitives";
import { Pill, RiskScore, StatusBadge } from "@/components/ui/badges";
import { DataTable } from "@/components/ui/data-table";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { AccountDetail } from "@/components/security/account-detail";
import { ActivityChart } from "@/components/analytics/activity-chart";
import { useApp } from "@/components/layout/providers";
import { useMediaQuery } from "@/lib/use-media-query";
import { csvText, downloadText } from "@/lib/export";

export default function ScamWatchPage() {
  const { toast, settings } = useApp();
  const wide = useMediaQuery("(min-width: 1280px)");
  const { data, setData, loading, error, reload } = useAsync(api.getSuspiciousAccounts);
  useEffect(() => { const timer = setInterval(reload, 60000); return () => clearInterval(timer); }, [reload]);
  const [q, setQ] = useState("");
  const [level, setLevel] = useState("All risk levels");
  const [status, setStatus] = useState("All statuses");
  const [sel, setSel] = useState<string | null>(null);
  const [checked, setChecked] = useState<string[]>([]);
  const [dismiss, setDismiss] = useState(false);
  const [pending, setPending] = useState(false);
  const trend = useMemo(() => {
    const buckets = new Map<string, number>();
    for (let hour = 23; hour >= 0; hour--) { const at = new Date(Math.floor(Date.now() / 3600000) * 3600000 - hour * 3600000).toISOString(); buckets.set(at, 0); }
    for (const signal of data ?? []) { const at = new Date(Math.floor(Date.parse(signal.lastSeen) / 3600000) * 3600000).toISOString(); if (buckets.has(at)) buckets.set(at, buckets.get(at)! + 1); }
    return [...buckets].map(([day, value]) => ({ day: new Date(day).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", timeZone: settings.timeZone }), value }));
  }, [data, settings.timeZone]);

  const rows = useMemo(() => (data ?? []).filter((a) =>
    (a.username + a.userId + a.patterns.join(" ")).toLowerCase().includes(q.toLowerCase()) &&
    (level === "All risk levels" || riskLevel(a.risk) === level.toLowerCase()) &&
    (status === "All statuses" || a.status === status.toLowerCase().replace(" ", "-"))
  ), [data, q, level, status]);

  const account = data?.find((a) => a.id === sel) ?? null;
  const patch = (id: string, f: (a: SuspiciousAccount) => SuspiciousAccount) => setData((data ?? []).map((a) => (a.id === id ? f(a) : a)));
  const stamp = () => new Date().toISOString();
  async function review(target: SuspiciousAccount, action: { status?: ReviewStatus; note?: string }) {
    await api.reviewSignal(target.id, action);
    patch(target.id, current => ({ ...current, ...(action.status ? { status: action.status } : {}), ...(action.note ? { notes: [...current.notes, { at: stamp(), text: action.note }] } : {}), history: [{ at: stamp(), text: action.note ? "Analyst note added" : `Review status changed to ${action.status}` }, ...current.history] }));
  }
  async function safely(action: () => Promise<void>) { if (pending) return; setPending(true); try { await action(); } catch (error) { toast(error instanceof Error ? error.message : "Review could not save", "danger"); } finally { setPending(false); } }

  const setStatusFor = (s: ReviewStatus) => {
    if (!account) return;
    if (s === "dismissed") return setDismiss(true);
    void safely(async () => { await review(account, { status: s }); toast(s === "reviewed" ? "Marked as reviewed" : "Marked for review"); });
  };
  const exportSummary = () => {
    if (!account) return;
    const txt = `Review summary (automated signals, not a confirmed finding)\nUser: ${account.username}\nUser ID: ${account.userId}\nRisk score: ${account.risk}/100\nPatterns: ${account.patterns.join(", ")}\nReasons:\n- ${account.reasons.join("\n- ")}\nStatus: ${account.status}\nNotes:\n${account.notes.map((n) => `- ${n.text}`).join("\n")}\n`;
    const url = URL.createObjectURL(new Blob([txt], { type: "text/plain" }));
    const el = document.createElement("a"); el.href = url; el.download = `review-${account.username.replace("@", "")}.txt`; el.click(); URL.revokeObjectURL(url);
    toast("Review summary exported");
  };
  const bulk = (s: ReviewStatus) => void safely(async () => { let saved = 0; for (const target of (data ?? []).filter(item => checked.includes(item.id))) { await api.reviewSignal(target.id, { status: s }); saved++; setData(current => (current ?? []).map(item => item.id === target.id ? { ...item, status: s } : item)); } toast(`${saved} reviews saved`); setChecked([]); });

  const detail = account && (
    <AccountDetail key={account.id} account={account} onClose={() => setSel(null)} onStatus={setStatusFor}
      onNote={(t) => review(account, { note: t }).then(() => { toast("Note saved"); })}
      onSaveEvidence={() => downloadText(JSON.stringify({ exportedAt: new Date().toISOString(), userId: account.userId, signals: account.reasons, evidence: account.evidenceRecords }, null, 2), `evidence-${account.userId}.json`, "application/json")} onExport={exportSummary} />
  );

  return (
    <>
      <PageHeader title="Scam Watch" subtitle="Explainable text patterns in readable messages from the last 24 hours. Scores are signals for human review."
        actions={<><Button onClick={reload}>Refresh</Button><Button onClick={() => downloadText(csvText([["username", "userId", "ruleScore", "server", "reviewStatus"], ...rows.map(item => [item.username, item.userId, item.risk, item.server, item.status])]), "watchlist.csv", "text/csv;charset=utf-8")}><Download />Export list</Button></>} />

      <Notice icon={<Info />} className="-mt-3 mb-6">Flags use explicit credential-request, guaranteed-return, payment-to-claim, lookalike-domain, and repeated-message rules. Review decisions and notes are saved privately in MongoDB. Message excerpts expire with the original 24-hour history.</Notice>
      <MetricStrip className="grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
        <MetricCard label="Flagged accounts" value={data?.length ?? "—"} icon={<ShieldAlert className="h-6 w-6" />} tone="danger" />
        <MetricCard label="New flags" value={data?.filter((a) => a.status === "new").length ?? "—"} icon={<Users className="h-6 w-6" />} tone="cyan" />
        <MetricCard label={`Score ≥ ${settings.scamThreshold}`} value={data?.filter((a) => a.risk >= settings.scamThreshold).length ?? "—"} icon={<AlertTriangle className="h-6 w-6" />} tone="danger" />
        <MetricCard label="Evidence records" value={data?.reduce((s, a) => s + a.evidence, 0) ?? "—"} icon={<FileText className="h-6 w-6" />} tone="violet" />
        <MetricCard label="Reviewed cases" value={data?.filter((a) => a.status === "reviewed").length ?? "—"} icon={<CheckCircle2 className="h-6 w-6" />} tone="ok" />
      </MetricStrip>

      <div className={`grid items-start gap-8 ${account && wide ? "xl:grid-cols-[minmax(0,1fr)_380px] 2xl:grid-cols-[minmax(0,1fr)_420px]" : ""}`}>
        <div className="min-w-0 space-y-10">
          <SectionCard title={`Flagged accounts · ${rows.length}`}>
            <div className="mb-3 flex flex-wrap gap-2">
              <SearchInput className="min-w-[220px] flex-1" value={q} onChange={setQ} placeholder="Search username, ID or pattern…" />
              <FilterDropdown label="Risk level" value={level} onChange={setLevel} options={["All risk levels", "Low", "Medium", "High", "Critical"]} />
              <FilterDropdown label="Status" value={status} onChange={setStatus} options={["All statuses", "New", "In Review", "Reviewed", "Dismissed"]} />
            </div>
            {checked.length > 0 && (
              <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-[13px]"><span className="pr-1 font-medium tabular-nums">{checked.length} selected</span><Button size="sm" onClick={() => bulk("in-review")}>Mark for Review</Button><Button size="sm" onClick={() => bulk("reviewed")}>Mark Reviewed</Button></div>
            )}
            <div className="panel px-1 pb-1"><AsyncBoundary loading={loading} error={error} onRetry={reload} rows={7}>
              <DataTable selectable selected={checked} onSelectedChange={setChecked} selectedId={sel} onRowClick={(r) => setSel(r.id)} pageSize={8} rows={rows}
                emptyTitle="No accounts match" emptyText="No flagged accounts for this filter."
                columns={[
                  { key: "u", header: "Username", sort: (r) => r.username, cell: (r) => <span className="flex items-center gap-2.5"><Avatar name={r.username} src={r.avatarUrl} size={28} /><span className="font-medium">{r.username}</span></span> },
                  { key: "r", header: "Risk signal", sort: (r) => r.risk, cell: (r) => <RiskScore score={r.risk} bar /> },
                  { key: "s", header: "Server", sort: (r) => r.server, cell: (r) => <span className="whitespace-nowrap text-muted">{r.server}</span> },
                  { key: "p", header: "Detected patterns", cell: (r) => <div className="flex min-w-[180px] flex-wrap gap-1">{r.patterns.map((p) => <Pill key={p}>{p}</Pill>)}</div> },
                  { key: "e", header: "Evidence", sort: (r) => r.evidence, cell: (r) => <span className="tabular-nums">{r.evidence}</span> },
                  { key: "l", header: "Last seen", cell: (r) => <span className="whitespace-nowrap text-xs text-subtle">{new Date(r.lastSeen).toLocaleString(undefined, { timeZone: settings.timeZone })}</span> },
                  { key: "st", header: "Status", sort: (r) => r.status, cell: (r) => <StatusBadge status={r.status} /> },
                ]} />
            </AsyncBoundary></div>
          </SectionCard>
          <SectionCard title="Latest signal activity" action={<span className="text-xs text-subtle">Last 24 hours · one latest signal per account/server</span>}>
            <ActivityChart data={trend} kind="area" height={180} />
          </SectionCard>
        </div>

        {account && wide && <aside aria-label="Account review" className="panel sticky top-0 max-h-[calc(100dvh-120px)] overflow-y-auto p-5 shadow-soft"><fieldset disabled={pending}>{detail}</fieldset></aside>}
      </div>

      {!wide && <Modal open={!!account} onOpenChange={(o) => !o && setSel(null)} title="Account review" side>{detail}</Modal>}
      <ConfirmDialog open={dismiss} onOpenChange={setDismiss} title="Dismiss this flag?" description="The account stays in history as dismissed. This only records your review decision; no action is taken against the user." confirmLabel="Dismiss flag"
        onConfirm={async () => { if (account) { await review(account, { status: "dismissed" }); toast("Flag dismissed", "info"); } }} />
    </>
  );
}
