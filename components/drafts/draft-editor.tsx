"use client";
import { useRef, useState } from "react";
import { Bold, Braces, Code, Copy, Folder, Italic, Link2, List, ListOrdered, Plus, Quote, Save, Trash2, Undo2 } from "lucide-react";
import type { Draft } from "@/types";
import { draftFolders } from "@/lib/workspace-defaults";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/primitives";
import { StatusBadge } from "@/components/ui/badges";

const VARIABLES = ["{user}", "{server}", "{channel}", "{date}"];

/** Markdown-flavoured editor: toolbar wraps the current selection with the matching syntax. */
export function DraftEditor({ draft, onChange, onSave, onCopy, onDelete, onRestore }: {
  draft: Draft; onChange: (d: Draft) => void; onSave: () => void; onCopy: () => void; onDelete: () => void; onRestore?: () => void;
}) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const [tag, setTag] = useState("");
  const [err, setErr] = useState("");

  const wrap = (before: string, after = before, linePrefix = false) => {
    const el = ta.current; if (!el) return;
    const { selectionStart: s, selectionEnd: e, value } = el;
    const sel = value.slice(s, e);
    const next = linePrefix
      ? value.slice(0, s) + sel.split("\n").map((l, i) => (before === "1. " ? `${i + 1}. ` : before) + l).join("\n") + value.slice(e)
      : value.slice(0, s) + before + (sel || "text") + after + value.slice(e);
    onChange({ ...draft, body: next });
    requestAnimationFrame(() => el.focus());
  };
  const insert = (t: string) => {
    const el = ta.current; const pos = el?.selectionStart ?? draft.body.length;
    onChange({ ...draft, body: draft.body.slice(0, pos) + t + draft.body.slice(pos) });
  };
  const tools = [
    { icon: Bold, label: "Bold", run: () => wrap("**") }, { icon: Italic, label: "Italic", run: () => wrap("_") },
    { icon: Link2, label: "Link", run: () => wrap("[", "](https://)") }, { icon: Code, label: "Code", run: () => wrap("`") },
    { icon: List, label: "Bulleted list", run: () => wrap("- ", "", true) }, { icon: ListOrdered, label: "Numbered list", run: () => wrap("1. ", "", true) },
    { icon: Quote, label: "Quote", run: () => wrap("> ", "", true) },
  ];
  const trashed = !!draft.trashed;

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line/70 px-5 py-2.5 text-[13px] text-muted sm:px-8">
        <label className="flex items-center gap-1.5"><Folder className="h-3.5 w-3.5 text-subtle" /><span className="sr-only">Folder</span>
          <select aria-label="Folder" className="field h-7 w-auto min-w-[120px] border-transparent bg-transparent pl-1.5 text-[13px] shadow-none hover:border-line" value={draft.folder} onChange={(e) => onChange({ ...draft, folder: e.target.value })} disabled={trashed}>{draftFolders.map((f) => <option key={f}>{f}</option>)}</select>
        </label>
        <span className="h-4 w-px bg-line" aria-hidden />
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5" aria-label="Tags">
          {draft.tags.map((t) => <Chip key={t} onRemove={trashed ? undefined : () => onChange({ ...draft, tags: draft.tags.filter((x) => x !== t) })}>{t}</Chip>)}
          {!trashed && <span className="flex items-center gap-1 rounded-md px-1 text-subtle focus-within:text-fg"><Plus className="h-3.5 w-3.5" /><input aria-label="Add tag" className="w-24 bg-transparent text-[13px] text-fg outline-none placeholder:text-subtle" placeholder="Add tag" value={tag} onChange={(e) => setTag(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && tag.trim()) { e.preventDefault(); onChange({ ...draft, tags: [...new Set([...draft.tags, tag.trim()])] }); setTag(""); } }} /></span>}
        </div>
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={!!draft.template} disabled={trashed} onChange={event => onChange({ ...draft, template: event.target.checked })} />Reusable template</label><StatusBadge status={draft.status} />
      </div>

      <div className="flex-1 px-5 pb-4 pt-6 sm:px-8">
        <input aria-label="Title" aria-invalid={!!err} aria-describedby={err ? "draft-title-error" : undefined} className="w-full bg-transparent font-serif text-[26px] leading-tight tracking-[-0.01em] text-fg outline-none placeholder:text-subtle disabled:text-muted" placeholder="Untitled draft" value={draft.title} onChange={(e) => { setErr(""); onChange({ ...draft, title: e.target.value }); }} disabled={trashed} />
        {err && <p id="draft-title-error" role="alert" className="mt-1 text-xs text-danger">{err}</p>}

        <div className="mt-4 flex flex-wrap items-center gap-0.5 rounded-lg border border-line/70 bg-surface/60 p-1" role="toolbar" aria-label="Formatting">
          {tools.map(({ icon: I, label, run }) => <button key={label} type="button" aria-label={label} title={label} disabled={trashed} onClick={run} className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-fg disabled:opacity-40"><I className="h-[15px] w-[15px]" /></button>)}
          <span className="mx-1 h-4 w-px bg-line" aria-hidden />
          <label className="flex items-center gap-1 text-muted"><Braces className="ml-1 h-3.5 w-3.5" />
            <select aria-label="Insert variable" disabled={trashed} className="h-7 cursor-pointer rounded-md bg-transparent px-1 text-[13px] text-muted outline-none transition-colors hover:bg-hover hover:text-fg" value="" onChange={(e) => e.target.value && insert(e.target.value)}>
              <option value="">Insert variable</option>{VARIABLES.map((v) => <option key={v}>{v}</option>)}
            </select>
          </label>
        </div>

        <textarea ref={ta} aria-label="Message content" readOnly={trashed} placeholder="Write your message…" className="mt-4 min-h-[300px] w-full resize-y bg-transparent text-[15px] leading-7 text-fg outline-none placeholder:text-subtle" value={draft.body} onChange={(e) => onChange({ ...draft, body: e.target.value })} />
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-line/70 px-5 py-3 sm:px-8">
        {trashed ? <Button variant="primary" onClick={onRestore}><Undo2 />Restore</Button> : <Button variant="primary" onClick={() => { if (!draft.title.trim()) return setErr("A title is required."); onSave(); }}><Save />Save</Button>}
        <Button onClick={onCopy}><Copy />Copy</Button>
        <Button variant="ghost" className="text-danger hover:bg-danger/[0.06] hover:text-danger" onClick={onDelete}><Trash2 />{trashed ? "Delete forever" : "Delete"}</Button>
        <span className="ml-auto text-xs tabular-nums text-subtle">{draft.body.length} characters</span>
      </div>
      <p className="px-5 pb-4 text-xs text-subtle sm:px-8">Drafts stay in this app. Copy the text and send it yourself — nothing is posted to Discord.</p>
    </div>
  );
}

