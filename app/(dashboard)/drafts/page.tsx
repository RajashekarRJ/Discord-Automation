"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Clock, FileText, LayoutTemplate, Plus, RefreshCw, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { useAsync } from "@/lib/use-async";
import { draftFolders } from "@/lib/workspace-defaults";
import { cn } from "@/lib/utils";
import type { Draft } from "@/types";
import { PageHeader, SearchInput, FilterDropdown, AsyncBoundary, EmptyState, Segmented } from "@/components/ui/primitives";
import { StatusBadge } from "@/components/ui/badges";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DraftEditor } from "@/components/drafts/draft-editor";
import { useApp } from "@/components/layout/providers";

type Tab = "mine" | "templates" | "recent" | "trash";
export default function DraftsPage() {
  const { toast, settings } = useApp();
  const { data, setData, loading, error, reload } = useAsync(api.getDrafts);
  const [tab, setTab] = useState<Tab>("mine"); const [q, setQ] = useState(""); const [folder, setFolder] = useState("All folders"); const [sort, setSort] = useState("Newest");
  const [selected, setSelected] = useState(""); const [confirm, setConfirm] = useState(false); const [pending, setPending] = useState(false); const busy = useRef(false);
  const [dirty, setDirty] = useState<string[]>([]);
  useEffect(() => {
    const protect = (event: BeforeUnloadEvent) => { if (dirty.length) { event.preventDefault(); event.returnValue = ""; } };
    const navigate = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (dirty.length && link && link.href !== window.location.href && !window.confirm("Leave Drafts and discard unsaved edits?")) { event.preventDefault(); event.stopPropagation(); }
    };
    window.addEventListener("beforeunload", protect); document.addEventListener("click", navigate, true);
    return () => { window.removeEventListener("beforeunload", protect); document.removeEventListener("click", navigate, true); };
  }, [dirty.length]);
  const list = useMemo(() => (data ?? []).filter(draft => (tab === "trash" ? draft.trashed : !draft.trashed) && (tab !== "templates" || draft.template) && (tab !== "recent" || draft.lastUsed)
    && (folder === "All folders" || draft.folder === folder) && `${draft.title} ${draft.body} ${draft.tags.join(" ")}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => sort === "Title" ? a.title.localeCompare(b.title) : Date.parse(tab === "recent" ? b.lastUsed! : b.updatedAt) - Date.parse(tab === "recent" ? a.lastUsed! : a.updatedAt)), [data, tab, folder, q, sort]);
  const draft = list.find(item => item.id === selected) ?? list[0];
  const replace = (saved: Draft) => { setData(current => current?.some(item => item.id === saved.id) ? current.map(item => item.id === saved.id ? saved : item) : [saved, ...(current ?? [])]); setDirty(current => current.filter(id => id !== saved.id)); };
  function edit(value: Draft) { setData(current => (current ?? []).map(item => item.id === value.id ? { ...value, status: "edited" } : item)); setDirty(current => [...new Set([...current, value.id])]); }
  async function mutate(action: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true; setPending(true);
    try { await action(); } catch (error) { toast(error instanceof Error ? error.message : "Draft action failed", "danger"); }
    finally { busy.current = false; setPending(false); }
  }
  const create = () => mutate(async () => { const result = await api.createDraft({ title: "Untitled draft", body: "", folder: "General", tags: [], status: "draft", template: false }); replace(result.data); setSelected(result.data.id); setTab("mine"); setFolder("All folders"); setQ(""); toast("Draft created"); });
  async function save() { if (!draft) return; await mutate(async () => { replace((await api.updateDraft({ ...draft, status: "ready" }, "save")).data); toast("Draft saved to MongoDB"); }); }
  async function remove() {
    if (!draft) return;
    if (draft.trashed) { await api.deleteDraft(draft); setData(current => (current ?? []).filter(item => item.id !== draft.id)); setDirty(current => current.filter(id => id !== draft.id)); }
    else replace((await api.updateDraft(draft, "trash")).data);
    toast(draft.trashed ? "Draft deleted" : "Moved to Trash");
  }
  const useTemplate = () => mutate(async () => { if (!draft) return; const result = await api.createDraft({ title: draft.title, body: draft.body, folder: draft.folder, tags: draft.tags, status: "draft", template: false }); replace(result.data); setSelected(result.data.id); setTab("mine"); setQ(""); toast("Template copied into a new draft"); });
  return <>
    <PageHeader title="Drafts" subtitle="Saved in MongoDB. Write, organize, and reuse messages; copy them to send manually."
      actions={<><Button disabled={pending} onClick={() => { if (!dirty.length || window.confirm("Reload and discard unsaved edits?")) { setDirty([]); reload(); } }}><RefreshCw />Reload</Button><Button variant="primary" loading={pending} onClick={() => void create()}><Plus />New Draft</Button></>} />
    <Segmented className="mb-5" value={tab} onChange={setTab} options={[{ value: "mine", label: "My Drafts", icon: <FileText /> }, { value: "templates", label: "Saved Templates", icon: <LayoutTemplate /> }, { value: "recent", label: "Recently Used", icon: <Clock /> }, { value: "trash", label: "Trash", icon: <Trash2 /> }]} />
    <div className="panel grid overflow-hidden xl:grid-cols-[360px_minmax(0,1fr)]">
      <aside aria-label="Draft list" className="min-w-0 border-b border-line bg-surface/70 xl:border-b-0 xl:border-r">
        <div className="space-y-2 border-b border-line/70 p-3"><SearchInput value={q} onChange={setQ} placeholder="Search drafts…" /><div className="flex gap-2"><FilterDropdown className="min-w-0 flex-1" label="Filter folder" value={folder} onChange={setFolder} options={["All folders", ...draftFolders]} /><FilterDropdown className="min-w-0 flex-1" label="Sort" value={sort} onChange={setSort} options={["Newest", "Title"]} /></div></div>
        <div className="px-4 py-3 text-xs text-subtle">{list.length} drafts{dirty.length ? ` · ${dirty.length} with unsaved edits` : ""}</div>
        <div className="max-h-[680px] overflow-y-auto p-2"><AsyncBoundary loading={loading} error={error} onRetry={reload} rows={5}>
          {!list.length ? <EmptyState title={tab === "trash" ? "Trash is empty" : "No drafts found"} text="Create a draft or save a reply from AI Assistant." /> : list.map(item => <button key={item.id} onClick={() => setSelected(item.id)} aria-current={item.id === draft?.id ? "true" : undefined} className={cn("w-full rounded px-3 py-3 text-left hover:bg-hover/60", item.id === draft?.id && "bg-hover")}>
            <span className="block truncate text-sm font-medium">{item.title}{dirty.includes(item.id) && <span className="ml-2 text-brand">· Unsaved</span>}</span><p className="mt-1 line-clamp-2 text-[13px] text-muted">{item.body || "Empty draft"}</p><div className="mt-2 flex items-center gap-2 text-2xs text-subtle"><StatusBadge status={item.status} /><span>{item.folder} · {new Date(item.updatedAt).toLocaleString(undefined, { timeZone: settings.timeZone })}</span></div>
          </button>)}
        </AsyncBoundary></div>
      </aside>
      <section aria-label="Draft editor" className="min-w-0">
        {draft ? <>
          {tab === "templates" && <div className="border-b border-line p-3"><Button disabled={pending} onClick={() => void useTemplate()}>Use template</Button></div>}
          <fieldset disabled={pending}><DraftEditor key={draft.id} draft={draft} onChange={edit} onSave={() => void save()}
            onCopy={() => void mutate(async () => { await navigator.clipboard.writeText(draft.body); const saved = (await api.updateDraft(draft, "used")).data; replace({ ...draft, revision: saved.revision, lastUsed: saved.lastUsed }); if (dirty.includes(draft.id)) setDirty(current => [...new Set([...current, draft.id])]); toast("Copied for manual sending"); })}
            onDelete={() => setConfirm(true)} onRestore={() => void mutate(async () => { replace((await api.updateDraft(draft, "restore")).data); setTab("mine"); toast("Draft restored"); })} /></fieldset>
        </> : <EmptyState title="No draft selected" text="Choose a draft or create one." />}
      </section>
    </div>
    <ConfirmDialog open={confirm} onOpenChange={setConfirm} destructive title={draft?.trashed ? "Delete permanently?" : "Move to Trash?"} description={draft?.trashed ? "This cannot be undone." : "The saved draft can be restored from Trash. Unsaved edits are not included."} confirmLabel={draft?.trashed ? "Delete forever" : "Move to Trash"} onConfirm={remove} />
  </>;
}
