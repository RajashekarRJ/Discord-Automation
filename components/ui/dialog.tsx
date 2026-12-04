"use client";
import * as D from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

interface ModalProps {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  side?: boolean;
  className?: string;
}

/** Centered modal, or a right-hand side panel when `side` is set. */
export function Modal({ open, onOpenChange, title, description, children, footer, side, className }: ModalProps) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-[var(--scrim)] data-[state=open]:animate-fade-in" />
        <D.Content
          className={cn(
            "fixed z-50 flex flex-col border-line bg-card text-fg shadow-pop outline-none",
            side
              ? "inset-y-0 right-0 h-full w-full max-w-[480px] border-l data-[state=open]:animate-drawer-in sm:inset-y-2 sm:right-2 sm:h-auto sm:rounded-xl sm:border"
              : "left-1/2 top-1/2 max-h-[min(88dvh,820px)] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 rounded-xl border data-[state=open]:animate-pop-in",
            className,
          )}
        >
          <div className="flex items-start justify-between gap-4 px-6 pb-2 pt-5">
            <div className="min-w-0">
              <D.Title className="break-words text-[17px] font-semibold tracking-[-0.01em]">{title}</D.Title>
              {description ? <D.Description className="mt-1 text-sm leading-relaxed text-muted">{description}</D.Description> : <D.Description className="sr-only">{title}</D.Description>}
            </div>
            <D.Close aria-label="Close" className="-mr-2 -mt-1 rounded-lg p-1.5 text-subtle transition-colors hover:bg-hover hover:text-fg"><X className="h-4 w-4" /></D.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-3">{children}</div>
          {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line/70 px-6 py-4">{footer}</div>}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
