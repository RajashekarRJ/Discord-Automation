"use client";
import { Hash, Images, MessageSquare } from "lucide-react";
import type { Channel } from "@/types";
import { cn } from "@/lib/utils";
import { AsyncBoundary, EmptyState } from "@/components/ui/primitives";

/** Categorised channel navigation. `activeId` highlights, `onSelect` receives the channel id. */
export function ChannelList({ channels, loading, error, onRetry, query = "", activeId, onSelect, compact }: {
  channels: Channel[]; loading: boolean; error: string | null; onRetry: () => void; query?: string; activeId?: string; onSelect: (id: string) => void; compact?: boolean;
}) {
  const rows = channels.filter((c) => !c.restricted && `${c.name} ${c.category}`.toLowerCase().includes(query.trim().toLowerCase()));
  const cats = [...new Set(rows.map((c) => c.category))];

  return (
    <AsyncBoundary loading={loading} error={error} onRetry={onRetry} rows={6}>
      {rows.length === 0 ? <EmptyState title="No channels" text="No accessible channels match." /> : (
        <div className="space-y-4">
          {cats.map((cat) => (
            <div key={cat}>
              <div className="eyebrow mb-1 flex items-center justify-between px-2"><span className="truncate">{cat}</span><span className="tabular-nums">{rows.filter((c) => c.category === cat).length}</span></div>
              {rows.filter((c) => c.category === cat).map((c) => (
                <button key={c.id} onClick={() => onSelect(c.id)}
                  aria-current={activeId === c.id ? "true" : undefined} className={cn("flex h-8 w-full items-center gap-2 rounded-lg px-2 text-left text-sm transition-colors", activeId === c.id ? "bg-card font-medium text-fg shadow-soft ring-1 ring-line" : "text-muted hover:bg-hover/70 hover:text-fg")}>
                  {c.type === 15 ? <MessageSquare className="h-3.5 w-3.5 shrink-0 text-subtle" /> : c.type === 16 ? <Images className="h-3.5 w-3.5 shrink-0 text-subtle" /> : <Hash className="h-3.5 w-3.5 shrink-0 text-subtle" />}
                  <span className="flex-1 truncate">{c.name}</span>
                  {[15, 16].includes(c.type ?? -1) && <span className="text-[10px] text-subtle">{c.type === 16 ? "Media" : "Forum"}</span>}
                  {c.unread > 0 && !compact && <span className="rounded-full bg-field px-1.5 text-2xs font-medium tabular-nums text-muted">{c.unread}</span>}
                  {compact && c.unread > 0 && <span className="text-xs">{c.unread}</span>}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </AsyncBoundary>
  );
}
