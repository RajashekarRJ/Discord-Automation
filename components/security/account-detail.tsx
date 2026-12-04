"use client";
import { useState } from "react";
import { Copy, Download, FileText, Info, Link2, MessageSquare, NotebookPen, X, CheckCircle2, Eye, Ban } from "lucide-react";
import { riskLevel } from "@/lib/utils";
import type { SuspiciousAccount } from "@/types";
import { Avatar, Notice } from "@/components/ui/primitives";
import { Pill, RiskBadge, StatusBadge } from "@/components/ui/badges";
import { Button } from "@/components/ui/button";
import { useApp } from "@/components/layout/providers";

export function AccountDetail({ account, onClose, onStatus, onNote, onSaveEvidence, onExport }: {
  account: SuspiciousAccount; onClose: () => void; onStatus: (s: SuspiciousAccount["status"]) => void;
  onNote: (t: string) => Promise<void>; onSaveEvidence: () => void; onExport: () => void;
}) {
  const [note, setNote] = useState("");
  const { settings } = useApp();
  const time = (value: string) => Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString(undefined, { timeZone: settings.timeZone }) : value;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lvl = riskLevel(account.risk);
  const tone = { low: "text-subtle", medium: "text-warn", high: "text-orange", critical: "text-danger" }[lvl];
  const circ = Math.PI * 70;

  return (
    <div className="space-y-5">
      <div className="flex items-start gap-3">
        <Avatar name={account.username} src={account.avatarUrl} size={44} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2"><h2 className="truncate text-[17px] font-semibold tracking-[-0.01em]">{account.username}</h2><StatusBadge status={account.status} /></div>
          <button className="mt-0.5 flex items-center gap-1 rounded text-xs tabular-nums text-muted transition-colors hover:text-fg" onClick={() => navigator.clipboard?.writeText(account.userId)} aria-label="Copy user ID">ID {account.userId}<Copy className="h-3 w-3" /></button>
          <div className="text-xs text-subtle">First seen: {time(account.firstSeen)}</div>
        </div>
        <button onClick={onClose} aria-label="Close details" className="rounded-lg p-1.5 text-subtle transition-colors hover:bg-hover hover:text-fg"><X className="h-4 w-4" /></button>
      </div>

      <Notice icon={<Info />}>Automated risk signal for human review. This is not a confirmation of wrongdoing.</Notice>

      <div className="flex items-center gap-4 rounded-xl border border-line px-4 py-3">
        <svg viewBox="0 0 160 90" className="w-28 shrink-0" role="img" aria-label={`Risk signal ${account.risk} of 100`}>
          <path d="M10 80 A70 70 0 0 1 150 80" fill="none" className="stroke-field" strokeWidth="10" strokeLinecap="round" />
          <path d="M10 80 A70 70 0 0 1 150 80" fill="none" className={tone} stroke="currentColor" strokeWidth="10" strokeLinecap="round" strokeDasharray={circ} strokeDashoffset={circ * (1 - account.risk / 100)} />
          <text x="80" y="70" textAnchor="middle" className="fill-fg" fontSize="30" fontWeight="500">{account.risk}</text>
          <text x="80" y="86" textAnchor="middle" className="fill-subtle" fontSize="10">/ 100</text>
        </svg>
        <div><RiskBadge level={lvl} /><div className="mt-2 text-xs text-muted">{account.evidence} evidence records · last seen {time(account.lastSeen)}</div></div>
      </div>

      <section><h3 className="eyebrow mb-2">Detected patterns</h3><div className="flex flex-wrap gap-1.5">{account.patterns.map((p) => <Pill key={p}>{p}</Pill>)}</div></section>

      <section>
        <h3 className="eyebrow mb-2">Why this account was flagged</h3>
        <ul className="space-y-1.5 text-sm leading-relaxed text-muted">{account.reasons.map((r) => <li key={r} className="flex gap-2.5"><span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-subtle" />{r}</li>)}</ul>
      </section>

      <section>
        <h3 className="eyebrow mb-2">Known aliases · {account.aliases.length}</h3>
        <div className="flex flex-wrap gap-1.5">{account.aliases.map((a) => <span key={a} className="rounded-md border border-line bg-surface px-2 py-0.5 text-xs">{a}</span>)}</div>
      </section>

      <section>
        <h3 className="eyebrow mb-2">Recent evidence · {account.evidenceRecords.length} of {account.evidence}</h3>
        <ul className="divide-y divide-line/70 rounded-xl border border-line">
          {account.evidenceRecords.map((e) => (
            <li key={e.id} className="flex gap-3 px-3 py-2.5">
              <span className="mt-0.5 text-subtle">{e.kind === "link" ? <Link2 className="h-4 w-4" /> : <MessageSquare className="h-4 w-4" />}</span>
              <div className="min-w-0 text-sm"><div className="break-words leading-relaxed">{e.content}</div><div className="mt-0.5 text-xs text-subtle">{e.location} · {time(e.time)}</div></div>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h3 className="eyebrow mb-2 flex items-center gap-1.5"><NotebookPen className="h-3.5 w-3.5" />Analyst notes</h3>
        <ul className="mb-2 space-y-1.5 text-sm">{account.notes.map((n, i) => <li key={i} className="border-l-2 border-line py-0.5 pl-3 leading-relaxed"><span className="text-xs text-subtle">{time(n.at)} · </span>{n.text}</li>)}</ul>
        <textarea aria-label="Add note" className="field h-20 resize-none" placeholder="Add a note…" value={note} onChange={(e) => setNote(e.target.value)} />
        <Button size="sm" className="mt-2" loading={saving} disabled={!note.trim()} onClick={async () => { setSaving(true); setError(null); try { await onNote(note.trim()); setNote(""); } catch (error) { setError(error instanceof Error ? error.message : "Note could not save"); } finally { setSaving(false); } }}>Add note</Button>
        {error && <p role="alert" className="mt-2 text-xs text-danger">{error}</p>}
      </section>

      <section>
        <h3 className="eyebrow mb-2">Review history</h3>
        <ul className="space-y-1 text-xs tabular-nums text-muted">{account.history.map((h, i) => <li key={i}>{time(h.at)} — {h.text}</li>)}</ul>
      </section>

      <div className="sticky bottom-0 grid grid-cols-2 gap-2 border-t border-line/70 bg-card pb-1 pt-3">
        <Button variant="primary" onClick={() => onStatus("in-review")}><Eye />Mark for review</Button>
        <Button variant="success" onClick={() => onStatus("reviewed")}><CheckCircle2 />Mark reviewed</Button>
        <Button onClick={onSaveEvidence}><FileText />Save evidence</Button>
        <Button onClick={onExport}><Download />Export summary</Button>
        <Button className="col-span-2" variant="ghost" onClick={() => onStatus("dismissed")}><Ban />Dismiss flag</Button>
      </div>
    </div>
  );
}
