"use client";
import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Account, Server } from "@/types";
import { Avatar } from "@/components/ui/primitives";

export function ServerIcon({ server, size = 44 }: { server: Pick<Server, "name" | "color" | "iconUrl">; size?: number }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  return <span className="flex shrink-0 select-none items-center justify-center overflow-hidden rounded-[30%] bg-field font-medium text-muted" style={{ width: size, height: size, fontSize: size * 0.36 }} aria-hidden>
    {server.iconUrl && failedUrl !== server.iconUrl ? <img src={server.iconUrl} alt="" width={size} height={size} className="h-full w-full object-cover" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailedUrl(server.iconUrl!)} /> : server.name.split(/\s+/).slice(0, 2).map((word) => word[0]).join("").toUpperCase()}
  </span>;
}

export function ServerCard({ server, accounts = [], selected, onSelect }: { server: Server; accounts?: Account[]; selected: boolean; onSelect: () => void }) {
  const members = server.accountIds?.length ?? 1;
  const mapped = server.status !== "not-scanned";
  return <button onClick={onSelect} aria-pressed={selected} aria-label={`Select ${server.name}`}
    className={cn("group flex w-full items-center gap-3 rounded-lg px-2.5 py-2.5 text-left transition-colors", selected ? "bg-card shadow-soft ring-1 ring-line" : "hover:bg-hover/60")}>
    <ServerIcon server={server} size={40} />
    <div className="min-w-0 flex-1">
      <div className="flex items-center justify-between gap-2"><span className="min-w-0 truncate text-sm font-medium">{server.name}</span>
        {accounts.length > 0 && <span className="inline-flex shrink-0 -space-x-1.5" aria-label={`Joined accounts: ${accounts.map((account) => account.alias).join(", ")}`}>
          {accounts.slice(0, 3).map((account) => <span key={account.id} title={`${account.alias} ${account.identifier}`} className={cn("inline-flex rounded-full ring-2", selected ? "ring-card" : "ring-surface")}><Avatar name={account.alias} src={account.avatarUrl} color={account.color} size={22} /></span>)}
          {accounts.length > 3 && <span className={cn("relative inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-full bg-field px-1 text-[10px] font-medium tabular-nums text-muted ring-2", selected ? "ring-card" : "ring-surface")} title={accounts.slice(3).map((account) => account.alias).join(", ")}>+{accounts.length - 3}</span>}
        </span>}
      </div>
      <div className="mt-0.5 text-xs tabular-nums text-subtle">{server.channels.toLocaleString()} channels · {members} {members === 1 ? "account" : "accounts"}</div>
      <div className={cn("mt-0.5 flex items-center gap-1.5 text-2xs", mapped ? "text-subtle" : "text-warn")}><span className={cn("h-1.5 w-1.5 rounded-full", mapped ? "bg-ok/70" : "bg-warn")} />{mapped ? "Structure mapped" : "Mapping pending"}</div>
    </div>
    <ChevronRight className={cn("h-4 w-4 shrink-0 transition-opacity", selected ? "text-muted" : "text-subtle opacity-0 group-hover:opacity-100")} />
  </button>;
}
