"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Hand, ShieldCheck, ShieldAlert, SlidersHorizontal, Sparkles } from "lucide-react";
import { api } from "@/lib/api";
import { useAsync } from "@/lib/use-async";
import { cn } from "@/lib/utils";
import { PageHeader, SearchInput, FilterDropdown, AsyncBoundary, EmptyState, Field, Segmented, Notice } from "@/components/ui/primitives";
import { Pill } from "@/components/ui/badges";
import { AIReplyCard, type ReplyKind } from "@/components/ai/ai-reply-card";
import { useApp } from "@/components/layout/providers";
import { Button } from "@/components/ui/button";

export default function AIAssistantPage() {
  const { toast, settings, settingsLoaded } = useApp();
  const { data, loading, error, reload } = useAsync(api.getRecommendations);
  const ai = useAsync(api.getAIStatus);
  const [sel, setSel] = useState("r1");
  const [q, setQ] = useState("");
  const [type, setType] = useState("All types");
  const [minScore, setMinScore] = useState("Any score");
  const [panel, setPanel] = useState<"list" | "assist">("list");
  const [tone, setTone] = useState("Professional");
  const [length, setLength] = useState("Medium");
  const [lang, setLang] = useState("English");
  const [goal, setGoal] = useState("Be helpful");
  const [ctx, setCtx] = useState(true);
  const [generated, setGenerated] = useState<Record<string, string>>({});
  const [generating, setGenerating] = useState(false);
  const generation = useRef(0);
  useEffect(() => { if (settingsLoaded) { setTone(settings.aiTone); setLength(settings.aiLength); setLang(settings.aiLanguage); setCtx(settings.useContext); } }, [settingsLoaded]);

  const list = useMemo(() => (data ?? []).filter((r) =>
    (r.summary + r.server + r.tags.join(" ")).toLowerCase().includes(q.toLowerCase()) &&
    (type === "All types" || r.type === type) && (minScore === "Any score" || r.score >= parseInt(minScore))), [data, q, type, minScore]);
  const rec = list.find((r) => r.id === sel) ?? list[0];
  const replyKey = JSON.stringify([rec?.id, tone, length, lang, goal, ctx]);
  async function generate() {
    if (!rec || generating) return;
    const version = ++generation.current; const key = replyKey; setGenerating(true);
    try { const reply = await api.generateReply(rec.id, { tone, length, language: lang, goal, useContext: ctx }); if (version === generation.current) setGenerated(current => ({ ...current, [key]: reply.data.text })); }
    catch (error) { toast(error instanceof Error ? error.message : "Reply generation failed", "danger"); }
    finally { if (version === generation.current) setGenerating(false); }
  }
  async function saveDraft(text: string) {
    if (!rec) return;
    await api.createDraft({ title: rec.summary.slice(0, 160) || "Suggested reply", body: text, folder: "Support", tags: [rec.type], status: "draft", template: false }); toast("Reply saved to Drafts");
  }

  const copy = async (t: string) => { await navigator.clipboard.writeText(t); toast("Reply copied — paste and send it manually"); };

  return (
    <>
      <PageHeader title="AI Assistant" subtitle="The latest 100 matching readable conversations from the last 24 hours, selected with text rules." actions={<Button onClick={() => { reload(); ai.reload(); }}>Refresh</Button>} />
      <Notice icon={<Hand />} className="-mt-3 mb-6">Generate reply sends the selected message and, if enabled, up to 10 preceding retained messages to OpenRouter. Review and copy the response for manual sending.</Notice>
      {ai.error && <Notice tone="warn" className="mb-6">{ai.error}</Notice>}
      {ai.data && !ai.data.configured && <Notice tone="warn" className="mb-6">AI generation needs OPENROUTER_API_KEY in the backend environment. Conversations and drafts remain available.</Notice>}

      <div className="mb-4 lg:hidden"><Segmented value={panel} onChange={setPanel} options={[{ value: "list", label: "Conversations" }, { value: "assist", label: "Assistant" }]} /></div>

      <div className="panel grid overflow-hidden lg:grid-cols-[340px_minmax(0,1fr)]">
        <aside aria-label="Recommended conversations" className={cn("min-w-0 flex-col bg-surface/70 lg:flex lg:border-r lg:border-line", panel !== "list" ? "hidden" : "flex")}>
          <div className="space-y-2 border-b border-line/70 p-3">
            <SearchInput value={q} onChange={setQ} placeholder="Search conversations…" />
            <div className="flex gap-2">
              <FilterDropdown className="min-w-0 flex-1" label="Conversation type" value={type} onChange={setType} options={["All types", "Hiring", "Help Request", "Question", "Feedback"]} />
              <FilterDropdown className="min-w-0 flex-1" label="Relevance" value={minScore} onChange={setMinScore} options={["Any score", "70+", "80+", "90+"]} />
            </div>
          </div>
          <div className="max-h-[70dvh] space-y-px overflow-y-auto p-2 lg:max-h-[780px]">
            <AsyncBoundary loading={loading} error={error} onRetry={reload} rows={5}>
              {list.length === 0 ? <EmptyState title="No conversations" text="Nothing matches these filters." /> : list.map((r) => (
                <button key={r.id} onClick={() => { setSel(r.id); setPanel("assist"); }} aria-current={rec?.id === r.id ? "true" : undefined}
                  className={cn("w-full rounded-lg px-3 py-2.5 text-left transition-colors", rec?.id === r.id ? "bg-card shadow-soft ring-1 ring-line" : "hover:bg-hover/60")}>
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 truncate text-sm font-medium">{r.server} <span className="font-normal text-subtle">#{r.channel}</span></span>
                    <span className="shrink-0 text-xs tabular-nums text-subtle" title="Relevance score">{r.score}</span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-[13px] leading-snug text-muted">{r.summary}</p>
                  <div className="mt-1.5 flex items-center gap-2 text-2xs text-subtle">
                    <span className="h-1 w-10 overflow-hidden rounded-full bg-track" aria-hidden><span className="block h-full rounded-full bg-brand/70" style={{ width: `${r.score}%` }} /></span>
                    <span className="truncate">{r.type} · {new Date(r.time).toLocaleString(undefined, { timeZone: settings.timeZone })}</span>
                  </div>
                </button>
              ))}
            </AsyncBoundary>
          </div>
        </aside>

        <section aria-label="Reply workspace" className={cn("min-w-0 lg:block", panel !== "assist" && "hidden")}>
          {!rec ? <EmptyState title="Select a conversation" text="Choose a recommended conversation to see context and suggested replies." /> : (
            <div className="mx-auto max-w-[860px] px-5 py-7 sm:px-8">
              <div className="flex flex-wrap items-center gap-2 text-xs text-subtle"><span>{rec.server}</span><span>·</span><span>#{rec.channel}</span>{rec.tags.map((t) => <Pill key={t}>{t}</Pill>)}</div>
              <h2 className="mt-2 font-serif text-[24px] font-normal leading-snug tracking-[-0.01em]">{rec.summary}</h2>

              <figure className="mt-6">
                <figcaption className="eyebrow mb-2">Original message</figcaption>
                <blockquote className="border-l-[3px] border-line pl-4 text-[15px] leading-relaxed">
                  <span className="mb-1 block text-[13px] font-medium text-muted">{rec.author}</span>
                  {rec.original}
                </blockquote>
              </figure>

              {ctx && <div className="mt-6"><div className="eyebrow mb-2">Context summary</div><p className="text-sm leading-relaxed text-muted">{rec.context}</p></div>}

              <div className={cn("mt-6 flex flex-wrap items-start gap-3 rounded-xl border px-4 py-3", rec.safety.tone === "ok" ? "border-line" : "border-warn/25 bg-warn/[0.05]")}>
                {rec.safety.tone === "ok" ? <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-ok" /> : <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warn" />}
                <div className="min-w-[200px] flex-1"><div className="flex flex-wrap items-center gap-2 text-sm font-medium">Safety check <Pill tone={rec.safety.tone}>{rec.safety.label}</Pill></div><p className="mt-0.5 text-[13px] leading-relaxed text-muted">{rec.safety.note}</p></div>
              </div>

              <div className="mt-9 flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="flex items-center gap-2 text-[15px] font-semibold"><Sparkles className="h-4 w-4 text-brand" />Suggested replies</h3>
                <Button variant="primary" disabled={!ai.data?.configured} loading={generating} onClick={() => void generate()}><Sparkles />{generated[replyKey] ? "Regenerate reply" : "Generate reply"}</Button>
              </div>
              <div className="mt-3" key={replyKey + generated[replyKey]}>{generated[replyKey] ? <AIReplyCard kind={tone as ReplyKind} text={generated[replyKey]} recommended onCopy={copy} onSave={saveDraft} /> : <p className="py-4 text-sm text-muted">Choose reply settings, then generate a response.</p>}</div>

              <details className="group mt-9 rounded-xl border border-line" open>
                <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-medium [&::-webkit-details-marker]:hidden"><SlidersHorizontal className="h-4 w-4 text-subtle" />Reply settings<span className="ml-auto text-xs font-normal text-subtle group-open:hidden">{tone} · {length} · {lang}</span></summary>
                <div className="border-t border-line/70 px-4 pb-4 pt-4">
                  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    <Field label="Tone"><FilterDropdown className="w-full" label="Reply tone" value={tone} onChange={setTone} options={["Professional", "Friendly", "Short", "Technical"]} /></Field>
                    <Field label="Length"><FilterDropdown className="w-full" label="Reply length" value={length} onChange={setLength} options={["Short", "Medium", "Long"]} /></Field>
                    <Field label="Language"><FilterDropdown className="w-full" label="Language" value={lang} onChange={setLang} options={["English", "Spanish", "French", "German", "Japanese"]} /></Field>
                    <Field label="Conversation goal"><FilterDropdown className="w-full" label="Goal" value={goal} onChange={setGoal} options={["Be helpful", "Build relationship", "Share a resource", "Answer a question"]} /></Field>
                  </div>
                  <label className="mt-4 flex w-fit cursor-pointer items-center gap-2.5 text-sm"><input type="checkbox" checked={ctx} onChange={(e) => setCtx(e.target.checked)} />Use surrounding channel context</label>
                </div>
              </details>
            </div>
          )}
        </section>
      </div>
    </>
  );
}

