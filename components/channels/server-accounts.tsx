"use client";
import { Avatar } from "@/components/ui/primitives";
import type { Account, Server } from "@/types";

export function ServerAccounts({ server, accounts, showCount = false }: {
  server: Server;
  accounts: ReadonlyMap<string, Account>;
  showCount?: boolean;
}) {
  const members = [...new Set(server.accountIds ?? [server.accountId])]
    .map((id) => accounts.get(id)).filter((account): account is Account => !!account);
  if (!members.length) return null;
  const names = members.map((account) => `${account.alias} (${account.identifier})`).join(", ");
  return <span className="inline-flex min-w-0 max-w-full items-center gap-2" role="img" aria-label={`Joined accounts: ${names}`} title={names}>
    <span className="inline-flex shrink-0 -space-x-1">
      {members.slice(0, 3).map((account) => <span key={account.id} className="inline-flex rounded-full ring-2 ring-card" title={`${account.alias} (${account.identifier})`}>
        <Avatar name={account.alias} src={account.avatarUrl} color={account.color} size={20} />
      </span>)}
      {members.length > 3 && <span className="relative inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-field px-1 text-[10px] font-medium text-muted ring-2 ring-card">+{members.length - 3}</span>}
    </span>
    {showCount && <span aria-hidden="true" className="truncate text-[11px] font-normal leading-5 text-muted">{members.length === 1 ? members[0].alias : `${members.length} accounts`}</span>}
  </span>;
}
