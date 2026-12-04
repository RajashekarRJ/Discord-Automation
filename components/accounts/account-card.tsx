"use client";
import { Hash, Clock, MoreVertical, Pause, Play, RefreshCw, Server, ShieldAlert, ShieldCheck } from "lucide-react";
import type { Account } from "@/types";
import { Avatar } from "@/components/ui/primitives";
import { StatusBadge } from "@/components/ui/badges";
import { Button } from "@/components/ui/button";
import { DropdownMenu, type MenuItem } from "@/components/ui/dropdown";
import type { ScanJob } from "@/types";
import { AccountProgress } from "./account-progress";
import { cn } from "@/lib/utils";

/** Compact variant (overview) or full row variant (accounts page). */
export function AccountCard({ account, variant = "compact", menu, onScan, onReconnect, scanning, scanPending, scanPaused, job, selected, onSelect }: {
  account: Account; variant?: "compact" | "row"; menu?: MenuItem[]; onScan?: () => void; onReconnect?: () => void; scanning?: boolean; scanPending?: boolean; scanPaused?: boolean; job?: ScanJob; selected?: boolean; onSelect?: () => void;
}) {
  const kebab = menu ? (
    <DropdownMenu trigger={<button aria-label={`Actions for ${account.alias}`} className="flex h-8 w-8 items-center justify-center rounded-lg text-subtle transition-colors hover:bg-hover hover:text-fg data-[state=open]:bg-hover data-[state=open]:text-fg"><MoreVertical className="h-4 w-4" /></button>} items={menu} />
  ) : null;

  if (variant === "compact") {
    return (
      <div className="min-w-0 py-3">
        <div className="flex items-start gap-3">
          <Avatar name={account.alias} src={account.avatarUrl} color={account.color} />
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium">{account.alias}<span className="font-normal text-subtle"> {account.identifier}</span></div>
            <StatusBadge status={account.status} />
          </div>
          {kebab}
        </div>
        <div className="mt-3 flex gap-4 text-xs text-muted"><span>{account.servers} servers</span><span>{account.channels} channels</span></div>
      </div>
    );
  }

  return (
    <div data-account-id={account.id} data-row className={cn("flex flex-wrap items-center gap-x-5 gap-y-3 border-b border-line/70 px-4 py-3.5 transition-colors last:border-b-0 hover:bg-surface/60", selected && "bg-brand/[0.04] hover:bg-brand/[0.06]")}>
      {onSelect && <input type="checkbox" aria-label={`Select ${account.alias}`} checked={selected ?? false} onChange={onSelect} />}
      <div className="flex w-[240px] min-w-0 items-center gap-3">
        <Avatar name={account.alias} src={account.avatarUrl} color={account.color} size={36} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2"><span className="truncate font-medium">{account.alias}</span><span className="shrink-0"><StatusBadge status={account.status} /></span></div>
          <div className="mt-0.5 break-all text-xs text-subtle">{account.identifier}</div>
        </div>
      </div>
      <Stat icon={<Server className="h-3.5 w-3.5" />} label="Servers" value={account.servers} />
      <Stat icon={<Hash className="h-3.5 w-3.5" />} label="Channels" value={account.channels} />
      <AccountProgress account={account.alias} job={job} issue={account.issue} />
      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        {(account.status === "offline" || account.status === "error") && onReconnect ? <Button size="sm" variant="solid" className="min-w-[104px]" onClick={onReconnect}><RefreshCw />Reconnect</Button> : <Button size="sm" variant="solid" className="min-w-[104px]" onClick={onScan} loading={scanPending} disabled={account.status === "offline" || account.status === "error"}>{scanPending ? null : scanning ? <Pause /> : <Play />}{scanning ? "Pause" : scanPaused ? "Resume Scan" : "Scan Now"}</Button>}
        {kebab}
      </div>
    </div>
  );
}

function Stat({ icon, label, value }: { icon: React.ReactNode; label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-[64px]">
      <div className="text-xs text-subtle">{label}</div>
      <div className="mt-0.5 flex items-center gap-1.5 text-sm font-medium tabular-nums [&>svg]:text-subtle">{icon}{value}</div>
    </div>
  );
}
