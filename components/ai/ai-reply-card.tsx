"use client";
import { useState } from "react";
import { Briefcase, Check, Code2, Copy, Pencil, Save, Smile, Zap } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

const icons = { Professional: Briefcase, Friendly: Smile, Short: Zap, Technical: Code2 } as const;
export type ReplyKind = keyof typeof icons;

/** Suggested reply: always editable before copying. There is deliberately no "send" action. */
export function AIReplyCard({ kind, text, recommended, onCopy, onSave }: {
  kind: ReplyKind; text: string; recommended?: boolean; onCopy: (t: string) => Promise<void>; onSave: (t: string) => Promise<void>;
}) {
  const [value, setValue] = useState(text);
  const [edit, setEdit] = useState(false);
  const [copied, setCopied] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function act(action: "copy" | "save") {
    if (pending) return; setPending(true); setError(null);
    try { if (action === "copy") { await onCopy(value); setCopied(true); setTimeout(() => setCopied(false), 1500); } else await onSave(value); }
    catch (error) { setError(error instanceof Error ? error.message : "The action failed. Retry."); }
    finally { setPending(false); }
  }
  const Icon = icons[kind];

  return (
    <div className={cn("flex flex-col rounded-xl border bg-card p-4 transition-colors", recommended ? "border-brand/40 shadow-soft" : "border-line")}>
      <div className="mb-2 flex items-center gap-2 text-[13px] font-medium"><Icon className="h-3.5 w-3.5 text-subtle" />{kind}{recommended && <span className="ml-auto text-2xs font-medium text-brand">Matches your tone</span>}</div>
      {edit ? (
        <textarea aria-label={`${kind} reply`} className="field min-h-[132px] flex-1 resize-y text-sm" value={value} onChange={(e) => setValue(e.target.value)} autoFocus />
      ) : (
        <p className="flex-1 whitespace-pre-wrap text-sm leading-relaxed text-fg/85">{value}</p>
      )}
      <div className="mt-3 flex flex-wrap gap-1.5 border-t border-line/70 pt-3">
        <Button size="sm" disabled={pending} variant="ghost" onClick={() => void act("copy")}>{copied ? <Check className="text-ok" /> : <Copy />}{copied ? "Copied" : "Copy"}</Button>
        <Button size="sm" variant="ghost" aria-pressed={edit} onClick={() => setEdit(!edit)}><Pencil />{edit ? "Done" : "Edit"}</Button>
        <Button size="sm" disabled={pending || !value.trim()} className="ml-auto" onClick={() => void act("save")}><Save />Save Draft</Button>
      </div>
      {error && <p role="alert" className="mt-2 text-xs text-danger">{error}</p>}
    </div>
  );
}
