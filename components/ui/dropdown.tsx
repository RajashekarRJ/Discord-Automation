"use client";
import * as M from "@radix-ui/react-dropdown-menu";
import { cn } from "@/lib/utils";

export interface MenuItem { label: string; onSelect?: () => void; danger?: boolean; icon?: React.ReactNode; separatorBefore?: boolean }

export function DropdownMenu({ trigger, items, align = "end", side, label }: { trigger: React.ReactNode; items: MenuItem[]; align?: "start" | "end"; side?: "top" | "bottom"; label?: React.ReactNode }) {
  return (
    <M.Root>
      <M.Trigger asChild>{trigger}</M.Trigger>
      <M.Portal>
        <M.Content align={align} side={side} sideOffset={6} collisionPadding={12} className="z-50 min-w-[200px] rounded-xl border border-line bg-card p-1 text-fg shadow-pop data-[state=open]:animate-menu-in">
          {label && <M.Label className="px-2.5 pb-1.5 pt-1.5 text-xs text-subtle">{label}</M.Label>}
          {items.map((it) => (
            <div key={it.label}>
              {it.separatorBefore && <M.Separator className="mx-1 my-1 h-px bg-line" />}
              <M.Item
                onSelect={it.onSelect}
                className={cn("flex cursor-pointer select-none items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13.5px] outline-none transition-colors data-[highlighted]:bg-hover [&_svg]:h-4 [&_svg]:w-4", it.danger ? "text-danger" : "text-fg [&_svg]:text-muted")}
              >
                {it.icon}{it.label}
              </M.Item>
            </div>
          ))}
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}
