"use client";
import { useState } from "react";
import { AlertTriangle, Inbox, Lock, RefreshCw, Search, TrendingDown, TrendingUp, Unplug } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "./button";
import { DemoBadge } from "./badges";

export function PageHeader({ title, subtitle, actions, demo }: { title: string; subtitle: string; actions?: React.ReactNode; demo?: boolean }) {
  return (
    <div className="mb-7 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
      <div className="min-w-0 max-w-3xl">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-serif text-[28px] font-normal leading-tight tracking-[-0.01em] text-fg">{title}</h1>
          {demo && <DemoBadge />}
        </div>
        <p className="mt-1.5 text-sm leading-relaxed text-muted">{subtitle}</p>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function SectionCard({ title, icon, action, children, className, bodyClass }: { title: string; icon?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; className?: string; bodyClass?: string }) {
  return (
    <section className={cn("flex min-w-0 flex-col", className)}>
      <header className="mb-3 flex min-h-8 items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold tracking-[-0.005em] [&>svg]:h-4 [&>svg]:w-4 [&>svg]:text-subtle">{icon}{title}</h2>
        {action}
      </header>
      <div className={cn("min-w-0 flex-1", bodyClass)}>{children}</div>
    </section>
  );
}

/** A single calm surface holding a row of metrics. Pass grid column classes via className. */
export function MetricStrip({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("panel mb-8 grid gap-x-2 gap-y-1 px-2 py-1.5", className)}>{children}</div>;
}

export function MetricCard({ label, value, delta, sub, icon, tone = "brand" }: { label: string; value: React.ReactNode; delta?: number; sub?: string; icon: React.ReactNode; tone?: "brand" | "violet" | "danger" | "ok" | "warn" | "cyan" }) {
  const t = { brand: "text-subtle", violet: "text-subtle", cyan: "text-subtle", danger: "text-danger/80", ok: "text-ok/80", warn: "text-warn/80" }[tone];
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-lg px-3 py-3">
      <div className="flex flex-1 items-start gap-1.5 text-[13px] leading-snug text-muted">
        <span className={cn("mt-px shrink-0 [&>svg]:h-3.5 [&>svg]:w-3.5", t)}>{icon}</span>
        <span className="min-w-0">{label}</span>
      </div>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-[24px] font-medium leading-none tracking-[-0.02em] tabular-nums">{value}</span>
        {delta !== undefined && (
          <span className={cn("inline-flex items-center gap-0.5 text-xs font-medium tabular-nums", delta >= 0 ? "text-ok" : "text-danger")}>
            {delta >= 0 ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}{delta >= 0 ? "+" : ""}{delta}%
          </span>
        )}
      </div>
      {/* Always reserve the footer line so values in a row stay aligned. */}
      <div className="h-[17px] truncate text-xs text-subtle">{sub}</div>
    </div>
  );
}

export function SearchInput({ value, onChange, placeholder = "Search…", className }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string }) {
  return (
    <div className={cn("relative", className)}>
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle" />
      {/* Browser tooling can inject data-sharkid before React hydrates these native controls. */}
      <input suppressHydrationWarning type="search" aria-label={placeholder} className="field pl-9 [&::-webkit-search-cancel-button]:hidden" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
    </div>
  );
}

export function FilterDropdown({ value, onChange, options, label, className }: { value: string; onChange: (v: string) => void; options: string[]; label: string; className?: string }) {
  return (
    <select suppressHydrationWarning aria-label={label} className={cn("field w-auto min-w-[130px]", className)} value={value} onChange={(e) => onChange(e.target.value)}>
      {options.map((o) => <option key={o} value={o}>{o}</option>)}
    </select>
  );
}

export function Segmented<T extends string>({ value, onChange, options, className }: { value: T; onChange: (v: T) => void; options: { value: T; label: React.ReactNode; icon?: React.ReactNode }[]; className?: string }) {
  return (
    <div role="tablist" className={cn("flex flex-wrap gap-5 border-b border-line", className)}>
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn("-mb-px flex items-center gap-2 whitespace-nowrap border-b-2 pb-2.5 pt-1 text-sm transition-colors [&>svg]:h-4 [&>svg]:w-4", value === o.value ? "border-fg font-medium text-fg" : "border-transparent text-muted hover:text-fg")}
        >{o.icon}{o.label}</button>
      ))}
    </div>
  );
}

export function ProgressBar({ value, className, tone = "gradient" }: { value: number; className?: string; tone?: "gradient" | "ok" | "warn" | "danger" }) {
  const c = { gradient: "bg-brand", ok: "bg-ok", warn: "bg-warn", danger: "bg-danger" }[tone];
  return (
    <div className={cn("h-1.5 w-full overflow-hidden rounded-full bg-track", className)} role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
      <div className={cn("h-full rounded-full transition-[width] duration-500", c)} style={{ width: `${value}%` }} />
    </div>
  );
}

export function Avatar({ name, src, color = "rgb(var(--subtle))", size = 44 }: { name: string; src?: string; color?: string; size?: number }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  return (
    <span className="inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full font-medium text-white" style={{ background: color, width: size, height: size, fontSize: size * 0.4 }} aria-hidden>
      {src && failedSrc !== src ? <img src={src} alt="" width={size} height={size} className="h-full w-full object-cover" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailedSrc(src)} /> : name.replace("@", "").slice(0, 1).toUpperCase()}
    </span>
  );
}

export function EmptyState({ title, text, icon, action, variant = "empty" }: { title: string; text?: string; icon?: React.ReactNode; action?: React.ReactNode; variant?: "empty" | "denied" | "nodata" | "disconnected" }) {
  const Icon = variant === "denied" ? Lock : variant === "disconnected" ? Unplug : Inbox;
  return (
    <div className="flex flex-col items-center justify-center gap-1.5 px-6 py-12 text-center" data-variant={variant}>
      <div className="mb-1.5 flex h-10 w-10 items-center justify-center rounded-full bg-field text-subtle [&>svg]:h-[18px] [&>svg]:w-[18px]">{icon ?? <Icon />}</div>
      <div className="text-[15px] font-medium">{title}</div>
      {text && <p className="max-w-sm text-sm leading-relaxed text-muted">{text}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-1.5 px-6 py-12 text-center">
      <div className="mb-1.5 flex h-10 w-10 items-center justify-center rounded-full bg-danger/10 text-danger"><AlertTriangle className="h-[18px] w-[18px]" /></div>
      <div className="text-[15px] font-medium">Something went wrong</div>
      <p className="max-w-sm text-sm text-muted">{message}</p>
      {onRetry && <Button size="sm" className="mt-2" onClick={onRetry}><RefreshCw />Try again</Button>}
    </div>
  );
}

export function LoadingSkeleton({ rows = 5, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn("space-y-2.5 p-1", className)} aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton h-11 rounded-lg" style={{ opacity: 1 - i * 0.12 }} />)}
    </div>
  );
}

/** Standard loading / error / ready wrapper around any async section. */
export function AsyncBoundary({ loading, error, onRetry, rows, children }: { loading: boolean; error: string | null; onRetry?: () => void; rows?: number; children: React.ReactNode }) {
  if (loading) return <LoadingSkeleton rows={rows} />;
  if (error) return <ErrorState message={error} onRetry={onRetry} />;
  return <>{children}</>;
}

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] font-medium text-fg">{label}</span>
      {children}
      {error ? <span role="alert" className="mt-1.5 block text-xs text-danger">{error}</span> : hint ? <span className="mt-1.5 block text-xs text-subtle">{hint}</span> : null}
    </label>
  );
}

export function Chip({ children, onRemove }: { children: React.ReactNode; onRemove?: () => void }) {
  return (
    <span className="inline-flex h-6 items-center gap-1 rounded-md border border-line bg-surface pl-2 pr-1.5 text-xs text-fg">
      {children}
      {onRemove && <button type="button" aria-label="Remove" onClick={onRemove} className="ml-0.5 flex h-4 w-4 items-center justify-center rounded text-subtle hover:bg-hover hover:text-fg">×</button>}
    </span>
  );
}

/** Inline, low-emphasis notice (e.g. "sending is manual"). */
export function Notice({ icon, children, tone = "neutral", className }: { icon?: React.ReactNode; children: React.ReactNode; tone?: "neutral" | "warn" | "danger"; className?: string }) {
  const t = { neutral: "border-line bg-surface text-muted", warn: "border-warn/20 bg-warn/[0.06] text-warn", danger: "border-danger/25 bg-danger/[0.06] text-danger" }[tone];
  return <div className={cn("flex gap-2.5 rounded-lg border px-3 py-2.5 text-[13px] leading-relaxed [&>svg]:mt-0.5 [&>svg]:h-4 [&>svg]:w-4 [&>svg]:shrink-0", t, className)}>{icon}<div className="min-w-0">{children}</div></div>;
}
