"use client";
import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { EmptyState } from "./primitives";
import { Button } from "./button";

export interface Column<T> {
  key: string;
  header: React.ReactNode;
  cell: (row: T) => React.ReactNode;
  sort?: (row: T) => string | number;
  className?: string;
}

/** Sortable, optionally paginated and selectable table. Horizontally scrolls on small screens. */
export function DataTable<T extends { id: string }>({
  columns, rows, pageSize, onRowClick, selectedId, emptyTitle = "No results", emptyText = "Try adjusting your filters.",
  selectable, selected, onSelectedChange, dense,
}: {
  columns: Column<T>[]; rows: T[]; pageSize?: number; onRowClick?: (row: T) => void; selectedId?: string | null;
  emptyTitle?: string; emptyText?: string; selectable?: boolean; selected?: string[]; onSelectedChange?: (ids: string[]) => void; dense?: boolean;
}) {
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [dir, setDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(0);

  const sorted = useMemo(() => {
    const col = columns.find((c) => c.key === sortKey);
    if (!col?.sort) return rows;
    const f = col.sort;
    return [...rows].sort((a, b) => {
      const x = f(a), y = f(b);
      const r = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
      return dir === "asc" ? r : -r;
    });
  }, [rows, columns, sortKey, dir]);

  const pages = pageSize ? Math.max(1, Math.ceil(sorted.length / pageSize)) : 1;
  const cur = Math.min(page, pages - 1);
  const view = pageSize ? sorted.slice(cur * pageSize, (cur + 1) * pageSize) : sorted;
  const allSel = selectable && view.length > 0 && view.every((r) => selected?.includes(r.id));

  if (rows.length === 0) return <EmptyState title={emptyTitle} text={emptyText} />;

  return (
    <div>
      <div className="overflow-x-auto">
        <table className="tbl w-full min-w-[440px]">
          <thead>
            <tr>
              {selectable && (
                <th className="w-10">
                  <input type="checkbox" aria-label="Select all" checked={!!allSel} onChange={(e) => onSelectedChange?.(e.target.checked ? view.map((r) => r.id) : [])} />
                </th>
              )}
              {columns.map((c) => (
                <th key={c.key} className={c.className} aria-sort={sortKey === c.key ? (dir === "asc" ? "ascending" : "descending") : undefined}>
                  {c.sort ? (
                    <button className="-mx-1 inline-flex items-center gap-1 rounded px-1 transition-colors hover:text-fg" onClick={() => { if (sortKey === c.key) setDir(dir === "asc" ? "desc" : "asc"); else { setSortKey(c.key); setDir("desc"); } }}>
                      {c.header}
                      {sortKey === c.key && (dir === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
                    </button>
                  ) : c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {view.map((r) => (
              <tr
                key={r.id}
                onClick={() => onRowClick?.(r)}
                className={cn(onRowClick && "cursor-pointer", selectedId === r.id && "!bg-hover/80 shadow-[inset_2px_0_0_rgb(var(--accent))]", dense && "[&_td]:py-2")}
              >
                {selectable && (
                  <td onClick={(e) => e.stopPropagation()}>
                    <input type="checkbox" aria-label="Select row" checked={selected?.includes(r.id) ?? false}
                      onChange={(e) => onSelectedChange?.(e.target.checked ? [...(selected ?? []), r.id] : (selected ?? []).filter((x) => x !== r.id))} />
                  </td>
                )}
                {columns.map((c) => <td key={c.key} className={c.className}>{c.cell(r)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pageSize && pages > 1 && (
        <div className="mt-3 flex items-center justify-between border-t border-line/70 pt-3 text-xs text-muted">
          <span className="tabular-nums">{cur * pageSize + 1}–{Math.min((cur + 1) * pageSize, sorted.length)} of {sorted.length}</span>
          <div className="flex items-center gap-1">
            <Button size="icon" variant="ghost" aria-label="Previous page" disabled={cur === 0} onClick={() => setPage(cur - 1)}><ChevronLeft className="h-4 w-4" /></Button>
            <span className="px-1 tabular-nums">Page {cur + 1} of {pages}</span>
            <Button size="icon" variant="ghost" aria-label="Next page" disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)}><ChevronRight className="h-4 w-4" /></Button>
          </div>
        </div>
      )}
    </div>
  );
}
