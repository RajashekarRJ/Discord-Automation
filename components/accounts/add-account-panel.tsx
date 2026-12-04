"use client";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Check, Copy, Eye, EyeOff, Lock } from "lucide-react";
import { Modal } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { DISCORD_SESSION_SCRIPT } from "@/lib/discord-session-script";
import type { Account } from "@/types";

export function AddAccountPanel({ open, onOpenChange, onAdded }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdded: (account: Account) => void;
}) {
  const formId = useId();
  const [cookieData, setCookieData] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [reveal, setReveal] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "copying" | "copied" | "error">("idle");
  const busy = useRef(false);

  useEffect(() => {
    setCookieData("");
    setError(null);
    setReveal(false);
    setCopyState("idle");
  }, [open]);

  async function copyScript() {
    setCopyState("copying");
    try {
      await navigator.clipboard.writeText(DISCORD_SESSION_SCRIPT);
      setCopyState("copied");
    } catch { setCopyState("error"); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    if (!cookieData.trim()) {
      setError("Enter cookie data for the account.");
      return;
    }
    busy.current = true;
    setPending(true);
    setError(null);
    try {
      const result = await api.importAccount(cookieData);
      setCookieData("");
      onAdded(result.data);
      onOpenChange(false);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not connect this account. Please try again.");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <Modal side open={open} onOpenChange={(next) => { if (!busy.current) onOpenChange(next); }} title="Add account" description="Verify and connect a Discord account using its cookie or session data."
      footer={<><Button disabled={pending} onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" type="submit" form={formId} loading={pending} disabled={!cookieData.trim()}>{pending ? "Verifying account…" : "Add Account"}</Button></>}>
      <form id={formId} onSubmit={submit} className="space-y-5" aria-busy={pending}>
        <div className="border-b border-line pb-4">
          <div className="flex items-center justify-between gap-3"><span className="text-[13px] font-medium">Session export script</span><Button type="button" size="sm" disabled={pending} loading={copyState === "copying"} onClick={copyScript}>{copyState === "copied" ? <Check /> : <Copy />}{copyState === "copied" ? "Copied" : "Copy script"}</Button></div>
          <p className="mt-2 text-xs leading-relaxed text-muted">Copy the script to use in Discord’s browser console, then paste the copied JSON below.</p>
          <p role="status" className="mt-1 text-xs text-ok">{copyState === "copied" ? "Script copied to clipboard." : ""}</p>
          {copyState === "error" && <div className="mt-2"><p role="alert" className="mb-2 text-xs text-warn">Clipboard access was blocked. Select the script below and press Ctrl+C to copy it.</p><textarea aria-label="Account connection script" className="field h-auto w-full font-mono text-xs" rows={6} readOnly value={DISCORD_SESSION_SCRIPT} spellCheck={false} onFocus={event => event.currentTarget.select()} /></div>}
        </div>
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-3">
            <label htmlFor={`${formId}-cookie`} className="block text-[13px] font-medium">Cookie / session data</label>
            <button type="button" onClick={() => setReveal(!reveal)} aria-pressed={reveal} aria-controls={`${formId}-cookie`} className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs text-muted transition-colors hover:bg-hover hover:text-fg">{reveal ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}{reveal ? "Hide" : "Show"}</button>
          </div>
          {/* Masked by default so session secrets are not exposed on screen. The value is never logged or stored by this component. */}
          <textarea id={`${formId}-cookie`} name="cookieData" className="field min-h-64 resize-y font-mono text-[13px] leading-5" style={reveal ? undefined : ({ WebkitTextSecurity: "disc" } as React.CSSProperties)} rows={12}
            data-1p-ignore data-lpignore="true"
            placeholder={'Paste cookie/session JSON, e.g. {"authorization":"…","cookies":[…]}'} required maxLength={16000} autoComplete="off" autoCapitalize="off" spellCheck={false} disabled={pending}
            aria-describedby={`${formId}-cookie-hint`}
            value={cookieData} onChange={(event) => { setCookieData(event.target.value); setError(null); }} />
        </div>

        {error && <p role="alert" className="rounded-lg border border-danger/25 bg-danger/[0.06] px-3 py-2.5 text-sm text-danger">{error}</p>}

        <div id={`${formId}-cookie-hint`} className="flex gap-2.5 rounded-lg border border-line bg-surface px-3 py-2.5 text-[13px] leading-relaxed text-muted"><Lock className="mt-0.5 h-4 w-4 shrink-0 text-subtle" />Paste a cookie export containing authorization, session JSON with a token, or an OAuth access_token. Discord browser cookies alone do not include API authorization. Credentials are verified with Discord and stored encrypted.</div>
      </form>
    </Modal>
  );
}
