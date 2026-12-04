import { cn, riskLevel } from "@/lib/utils";

type Tone = "ok" | "warn" | "danger" | "info" | "violet" | "neutral" | "orange";

const toneClass: Record<Tone, string> = {
  ok: "bg-ok/10 text-ok",
  warn: "bg-warn/10 text-warn",
  danger: "bg-danger/10 text-danger",
  info: "bg-cyan/10 text-cyan",
  violet: "bg-violet/10 text-violet",
  neutral: "bg-field text-muted",
  orange: "bg-orange/10 text-orange",
};

export function Pill({ tone = "neutral", className, children }: { tone?: Tone; className?: string; children: React.ReactNode }) {
  return <span className={cn("inline-flex h-[22px] items-center gap-1.5 whitespace-nowrap rounded-full px-2 text-xs font-medium", toneClass[tone], className)}>{children}</span>;
}

const statusMap: Record<string, { tone: Tone; label: string; dot?: boolean }> = {
  online: { tone: "ok", label: "Online", dot: true },
  idle: { tone: "warn", label: "Idle", dot: true },
  offline: { tone: "neutral", label: "Offline", dot: true },
  error: { tone: "danger", label: "Error", dot: true },
  completed: { tone: "ok", label: "Completed" },
  processing: { tone: "info", label: "Processing", dot: true },
  queued: { tone: "neutral", label: "Queued" },
  paused: { tone: "warn", label: "Paused" },
  failed: { tone: "danger", label: "Failed" },
  cancelled: { tone: "neutral", label: "Cancelled" },
  restricted: { tone: "orange", label: "Access Restricted" },
  running: { tone: "ok", label: "Running", dot: true },
  secure: { tone: "ok", label: "Secure" },
  warning: { tone: "warn", label: "Warning" },
  healthy: { tone: "ok", label: "Healthy" },
  flagged: { tone: "danger", label: "Flagged" },
  monitored: { tone: "info", label: "Monitored" },
  "not-scanned": { tone: "neutral", label: "Not scanned" },
  ready: { tone: "ok", label: "Ready", dot: true },
  draft: { tone: "neutral", label: "Draft", dot: true },
  edited: { tone: "warn", label: "Edited", dot: true },
  scheduled: { tone: "info", label: "Scheduled", dot: true },
  new: { tone: "orange", label: "New", dot: true },
  "in-review": { tone: "warn", label: "In Review", dot: true },
  reviewed: { tone: "ok", label: "Reviewed", dot: true },
  dismissed: { tone: "neutral", label: "Dismissed", dot: true },
};

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  const s = statusMap[status] ?? { tone: "neutral" as Tone, label: status };
  return (
    <Pill tone={s.tone}>
      {s.dot && <span className={cn("h-1.5 w-1.5 rounded-full bg-current", status === "processing" && "animate-pulse")} />}
      {label ?? s.label}
    </Pill>
  );
}

const riskTone = { low: "neutral", medium: "warn", high: "orange", critical: "danger" } as const;

export function RiskBadge({ level }: { level: "low" | "medium" | "high" | "critical" }) {
  return <Pill tone={riskTone[level]} className="capitalize">{level}</Pill>;
}

/** Numeric risk signal + compact bar. Colour follows low/medium/high/critical; it is a review cue, not a verdict. */
export function RiskScore({ score, bar }: { score: number; bar?: boolean }) {
  const lvl = riskLevel(score);
  const text = { low: "text-muted", medium: "text-warn", high: "text-orange", critical: "text-danger" }[lvl];
  const barCol = { low: "bg-subtle", medium: "bg-warn", high: "bg-orange", critical: "bg-danger" }[lvl];
  return (
    <span className="inline-flex items-center gap-2.5" title={`Risk signal ${score}/100 (${lvl})`}>
      <span className={cn("min-w-[22px] text-sm font-semibold tabular-nums", text)}>{score}</span>
      {bar && <span className="h-1 w-14 overflow-hidden rounded-full bg-track"><span className={cn("block h-full rounded-full", barCol)} style={{ width: `${score}%` }} /></span>}
    </span>
  );
}

export function DemoBadge({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex h-[22px] items-center gap-1.5 rounded-full border border-warn/25 bg-warn/[0.07] px-2 text-xs font-medium text-warn", className)} title="This page uses sample data and local state. It is not connected to live scanning.">
      <span className="h-1.5 w-1.5 rounded-full bg-current" />Demo data
    </span>
  );
}
