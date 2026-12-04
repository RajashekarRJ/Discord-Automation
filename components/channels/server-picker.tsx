"use client";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { Check, ChevronDown } from "lucide-react";
import { ServerIcon } from "@/components/servers/server-card";
import { ServerAccounts } from "@/components/channels/server-accounts";
import type { Account, Server } from "@/types";

export function ServerPicker({ servers, accounts, selected, loading, onSelect }: { servers: Server[]; accounts: ReadonlyMap<string, Account>; selected?: Server; loading: boolean; onSelect: (id: string) => void }) {
  return <div className="mb-3">
    <div className="mb-2 flex items-center justify-between px-0.5"><label htmlFor="channel-server" className="eyebrow">Server</label><span className="text-2xs tabular-nums text-subtle">{servers.length || ""}</span></div>
    <Menu.Root>
      <Menu.Trigger asChild>
        <button id="channel-server" type="button" aria-label={`Server: ${selected?.name ?? "Select a server"}`} disabled={loading || !servers.length}
          className="group flex w-full items-center gap-2 rounded-md border border-line bg-card p-2.5 text-left text-fg outline-none transition-colors hover:border-subtle/60 hover:bg-hover/50 focus-visible:ring-2 focus-visible:ring-brand/50 data-[state=open]:border-brand/60 data-[state=open]:bg-hover/50 disabled:cursor-not-allowed disabled:opacity-60" title={selected?.name}>
          {selected && <ServerIcon server={selected} size={32} />}
          <span className="line-clamp-2 min-w-0 flex-1 break-words text-[13px] font-semibold leading-5">{selected?.name ?? (loading ? "Loading servers…" : "No servers available")}</span>
          {selected && <span className="inline-flex shrink-0"><ServerAccounts server={selected} accounts={accounts} /></span>}
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-subtle transition-transform group-data-[state=open]:rotate-180" />
        </button>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="start" sideOffset={6} collisionPadding={12} aria-label="Choose a server"
          className="z-50 max-h-[min(440px,var(--radix-dropdown-menu-content-available-height))] w-[min(420px,calc(100vw-24px))] animate-menu-in overflow-y-auto rounded-md border border-line bg-card p-1.5 shadow-pop outline-none">
          <Menu.Label className="sticky -top-1.5 z-10 -mx-1.5 -mt-1.5 mb-1.5 flex items-center justify-between border-b border-line bg-card px-3.5 py-3 text-xs font-medium text-muted">Switch server<span className="text-2xs font-normal tabular-nums text-subtle">{servers.length} available</span></Menu.Label>
          <Menu.RadioGroup value={selected?.id ?? ""} onValueChange={onSelect}>
            {servers.map((server) => <Menu.RadioItem key={server.id} value={server.id} textValue={server.name}
              className="flex cursor-pointer items-center gap-3 rounded px-2 py-2.5 text-sm text-fg outline-none transition-colors data-[highlighted]:bg-hover data-[state=checked]:bg-brand/10">
              <ServerIcon server={server} size={36} />
              <span className="min-w-0 flex-1 break-words text-[13px] font-medium leading-5">{server.name}</span>
              <span className="inline-flex shrink-0"><ServerAccounts server={server} accounts={accounts} /></span>
              <span className="flex h-4 w-4 shrink-0 items-center justify-center"><Menu.ItemIndicator><Check className="h-4 w-4 text-brand" /></Menu.ItemIndicator></span>
            </Menu.RadioItem>)}
          </Menu.RadioGroup>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  </div>;
}
