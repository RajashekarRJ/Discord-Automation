"use client";
import { BellRing, BellOff } from "lucide-react";
import { cn } from "@/lib/utils";
import type { NotificationItem } from "@/types";
import { EmptyState } from "@/components/ui/primitives";

const dot = { ok: "bg-ok", warn: "bg-warn", danger: "bg-danger", info: "bg-cyan" } as const;

export function NotificationPanel({ items, unread, onRead, nextCursor, onLoadMore, loadingMore, error, desktop, onDesktop }: { items: NotificationItem[]; unread: number; onRead: (notes: NotificationItem[]) => void; nextCursor: string | null; onLoadMore: () => void; loadingMore: boolean; error: string | null; desktop: boolean; onDesktop: () => void }) {
  return (
    <div role="dialog" aria-label="Notifications" className="absolute right-0 top-11 z-40 flex max-h-[min(560px,calc(100dvh-80px))] w-[380px] max-w-[calc(100vw-1.5rem)] animate-menu-in flex-col overflow-hidden rounded-xl border border-line bg-card shadow-pop">
      <div className="flex items-center justify-between gap-3 px-4 pb-2 pt-3.5">
        <div className="flex items-baseline gap-2"><span className="text-[15px] font-semibold">Updates</span><span className="text-xs tabular-nums text-subtle">{unread} unread</span></div>
        <button disabled={!items.some((item) => !item.read)} className="rounded-md px-1.5 py-0.5 text-xs font-medium text-brand transition-colors hover:bg-brand/10 disabled:text-subtle disabled:hover:bg-transparent" onClick={() => onRead(items.filter((item) => !item.read))}>Mark shown read</button>
      </div>
      {items.length === 0 ? (
        <EmptyState title="You're all caught up" text="Account updates will appear here." />
      ) : (
        <ul className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-1.5">
          {items.map((n) => (
            <li key={n.id}>
              <button onClick={() => onRead([n])} className="flex w-full gap-3 rounded-lg px-2.5 py-2.5 text-left transition-colors hover:bg-hover/70">
                <span className={cn("mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full", n.read ? "bg-transparent" : dot[n.tone])} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className={cn("block text-[13.5px] leading-snug", n.read ? "text-muted" : "font-medium text-fg")}>{n.title}{!n.read && <span className="sr-only"> (unread)</span>}</span>
                  <span className="mt-0.5 block break-words text-[13px] leading-snug text-muted">{n.body}</span>
                  <span className="mt-1 block text-2xs tabular-nums text-subtle">{new Date(n.time).toLocaleString()}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="px-4 py-2 text-xs text-danger">{error}</p>}
      {nextCursor && <button className="mx-1.5 mb-1.5 rounded-lg py-2 text-xs font-medium text-muted transition-colors hover:bg-hover hover:text-fg disabled:opacity-50" disabled={loadingMore} onClick={onLoadMore}>{loadingMore ? "Loading…" : "Load older updates"}</button>}
      <div className="border-t border-line/70 px-1.5 py-1.5">
        <button className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs text-muted transition-colors hover:bg-hover hover:text-fg" onClick={onDesktop}>
          {desktop ? <BellOff className="h-3.5 w-3.5" /> : <BellRing className="h-3.5 w-3.5" />}{desktop ? "Turn off desktop alerts" : "Enable desktop alerts"}
        </button>
      </div>
    </div>
  );
}
