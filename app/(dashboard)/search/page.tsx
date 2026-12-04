"use client";
import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Search } from "lucide-react";
import { useAsync } from "@/lib/use-async";
import { api } from "@/lib/api";
import { PageHeader, SearchInput, Segmented, AsyncBoundary, EmptyState, Avatar } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { useApp } from "@/components/layout/providers";

export default function SearchPage() {
  return <Suspense fallback={<p className="text-sm text-muted">Loading search…</p>}><WorkspaceSearch /></Suspense>;
}
function WorkspaceSearch() {
  const { settings } = useApp();
  const params = useSearchParams(); const initialQuery = params.get("q") ?? "";
  const [query, setQuery] = useState(""); const [search, setSearch] = useState(""); const [kind, setKind] = useState("all");
  useEffect(() => { setQuery(initialQuery); setSearch(initialQuery.trim()); }, [initialQuery]);
  const { data, loading, error, reload } = useAsync(() => search.length >= 2 ? api.search(search) : Promise.resolve({ data: [], demo: false }), [search]);
  const rows = (data ?? []).filter(result => kind === "all" || result.kind === kind);
  return <>
    <PageHeader title="Search" subtitle="Find readable servers, channels, authors, and retained messages from the last 24 hours." />
    <form className="mb-5 flex max-w-3xl gap-2" onSubmit={event => { event.preventDefault(); if (query.trim().length >= 2) { setSearch(query.trim()); window.history.replaceState(null, "", `/search?q=${encodeURIComponent(query.trim())}`); if (query.trim() === search) reload(); } }}>
      <SearchInput className="flex-1" value={query} onChange={setQuery} placeholder="Search the workspace…" /><Button variant="primary" disabled={query.trim().length < 2 || loading} type="submit"><Search />Search</Button>
    </form>
    <Segmented className="mb-5" value={kind} onChange={setKind} options={[{ value: "all", label: "All" }, { value: "server", label: "Servers" }, { value: "channel", label: "Channels" }, { value: "user", label: "Users" }, { value: "message", label: "Messages" }]} />
    <AsyncBoundary loading={loading} error={error} onRetry={reload} rows={5}>
      {search.length < 2 ? <EmptyState title="Search your workspace" text="Enter at least two characters." /> : !rows.length ? <EmptyState title="No matching results" text="Try another phrase. Message and author results only include readable retained history." /> : <>
        <p className="mb-3 text-xs text-subtle">{rows.length} results{(data?.length ?? 0) >= 60 ? " · showing the first 60 matches; narrow your search for more" : ""}</p>
        <ul className="max-w-5xl divide-y divide-line">{rows.map(result => <li key={`${result.kind}:${result.id}`}><Link href={result.url} className="flex gap-3 rounded px-2 py-4 hover:bg-hover/50">
          <Avatar name={result.title} src={result.avatarUrl} size={32} /><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-3"><h2 className="break-words text-sm font-medium">{result.title}</h2><span className="text-2xs capitalize text-subtle">{result.kind}</span>{result.time && <time className="text-2xs text-subtle">{new Date(result.time).toLocaleString(undefined, { timeZone: settings.timeZone })}</time>}</div><p className="mt-1 whitespace-pre-line break-words text-sm text-muted">{result.description}</p></div>
        </Link></li>)}</ul>
      </>}
    </AsyncBoundary>
  </>;
}
