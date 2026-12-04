"use client";
import { useEffect, useRef, useState } from "react";
import { Modal } from "./dialog";
import { Button } from "./button";

export function ConfirmDialog({
  open, onOpenChange, title, description, confirmLabel = "Confirm", destructive, onConfirm,
}: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description: string;
  confirmLabel?: string; destructive?: boolean; onConfirm: () => void | Promise<void>;
}) {
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setError(null); }, [open]);

  async function confirm() {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError(null);
    try {
      await onConfirm();
      onOpenChange(false);
    } catch (error) {
      setError(error instanceof Error ? error.message : "The action failed. Please try again.");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return (
    <Modal
      open={open}
      onOpenChange={(next) => { if (!busy.current) onOpenChange(next); }}
      title={title}
      footer={
        <>
          <Button disabled={pending} onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant={destructive ? "danger" : "primary"} loading={pending} onClick={() => void confirm()}>{confirmLabel}</Button>
        </>
      }
    >
      <div aria-busy={pending}>
        <p className="text-sm leading-relaxed text-muted">{description}</p>
        {error && <p role="alert" className="mt-3 rounded-lg border border-danger/25 bg-danger/[0.06] px-3 py-2.5 text-sm text-danger">{error}</p>}
      </div>
    </Modal>
  );
}
