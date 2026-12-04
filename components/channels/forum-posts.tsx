"use client";
import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Archive, Images, MessageSquare, RefreshCw } from "lucide-react";
import { api } from "@/lib/api";
import type { Channel, ForumPostPage } from "@/types";
import { AsyncBoundary, EmptyState, SearchInput } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";

export function ForumPosts({ forum, serverName, refreshKey, onSelect }: { forum: Channel; serverName?: string; refreshKey: number; onSelect: (post: Channel) => void }) {
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [posts, setPosts] = useState<Channel[]>([]);
  const [pagination, setPagination] = useState<ForumPostPage["pagination"]>({ hasMore: false, nextOffset: null });
  const [warning, setWarning] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const generation = useRef(0);
  const busy = useRef(false);
  useEffect(() => { const timer = setTimeout(() => setSearch(query.trim()), 250); return () => clearTimeout(timer); }, [query]);
  useEffect(() => {
    const version = ++generation.current;
    busy.current = false; setLoading(true); setMore(false); setError(null); setWarning(undefined); setPosts([]); setPagination({ hasMore: false, nextOffset: null });
    void api.getForumPosts(forum.id, { q: search }).then(page => {
      if (version !== generation.current) return;
      setPosts(page.data); setPagination(page.pagination); setWarning(page.warning);
    }).catch(failure => { if (version === generation.current) setError(failure instanceof Error ? failure.message : "Could not load forum posts."); })
      .finally(() => { if (version === generation.current) setLoading(false); });
    return () => { ++generation.current; };
  }, [forum.id, search, refreshKey, retry]);
  async function loadMore() {
    if (busy.current || pagination.nextOffset === null) return;
    const version = generation.current;
    busy.current = true; setMore(true); setError(null);
    try {
      const page = await api.getForumPosts(forum.id, { q: search, offset: pagination.nextOffset });
      if (version !== generation.current) return;
      setPosts(current => [...new Map([...current, ...page.data].map(post => [post.providerChannelId ?? post.id, post])).values()]);
      setPagination(page.pagination); setWarning(page.warning);
    } catch (failure) { if (version === generation.current) setError(failure instanceof Error ? failure.message : "Could not load more forum posts."); }
    finally { if (version === generation.current) { busy.current = false; setMore(false); } }
  }
  const Icon = forum.type === 16 ? Images : MessageSquare;
  return <>
    <header className="shrink-0 border-b border-line px-5 py-4">
      <div className="flex items-start justify-between gap-3"><div className="min-w-0"><h2 className="flex items-center gap-2 text-base font-semibold"><Icon className="h-4 w-4 shrink-0 text-subtle" /><span className="break-words">{forum.name}</span></h2><p className="mt-1 text-xs text-muted">{serverName} · {forum.type === 16 ? "Media posts" : "Forum posts"}</p></div><Button size="sm" variant="ghost" aria-label="Refresh forum posts" onClick={() => setRetry(value => value + 1)}><RefreshCw /></Button></div>
      {forum.description && <p className="mt-2 line-clamp-3 whitespace-pre-line text-[13px] leading-relaxed text-muted">{forum.description}</p>}
      <p className="mt-2 text-2xs text-subtle">Active and archived posts · open a post to read its available Discord history</p>
      <div className="mt-4"><SearchInput value={query} onChange={setQuery} placeholder="Search forum posts…" /></div>
    </header>
    <div aria-label="Forum posts" className="max-h-[70dvh] min-h-[360px] overflow-y-auto px-5 py-3 lg:max-h-none lg:min-h-0 lg:flex-1">
      {warning && <p role="status" className="mb-3 text-xs text-warn">{warning} Showing saved posts.</p>}
      <AsyncBoundary loading={loading} error={posts.length ? null : error} onRetry={() => setRetry(value => value + 1)} rows={5}>
        {!posts.length ? <EmptyState title={search ? "No matching posts" : "No posts available"} text={search ? "Try another post title." : "No readable forum posts were returned for the connected accounts."} /> : <>
          <div className="mb-1 flex items-center justify-between py-2 text-2xs text-subtle"><span>{posts.length.toLocaleString()} posts loaded{pagination.total !== undefined ? ` of ${pagination.total.toLocaleString()}` : ""}</span><span>Latest activity</span></div>
          <ul className="divide-y divide-line/70">{posts.map(post => <li key={post.providerChannelId ?? post.id}><button type="button" onClick={() => onSelect(post)} className="group flex w-full items-start gap-3 rounded px-1 py-4 text-left transition-colors hover:bg-hover/50">
            <MessageSquare className="mt-0.5 h-4 w-4 shrink-0 text-subtle" /><span className="min-w-0 flex-1"><span className="block break-words text-sm font-medium leading-5">{post.name}</span><span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-subtle"><span>{(post.messageCount ?? 0).toLocaleString()} replies</span>{post.archived && <span className="inline-flex items-center gap-1"><Archive className="h-3 w-3" />Archived</span>}{post.lastMessageAt && <time dateTime={post.lastMessageAt}>{new Date(post.lastMessageAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</time>}</span></span><ArrowUpRight className="mt-0.5 h-4 w-4 shrink-0 text-subtle opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" />
          </button></li>)}</ul>
        </>}
        {error && posts.length > 0 && <p role="alert" className="mt-3 text-xs text-warn">{error}</p>}
        {pagination.hasMore && <div className="flex justify-center py-4"><Button size="sm" loading={more} onClick={() => void loadMore()}>Load more posts</Button></div>}
      </AsyncBoundary>
    </div>
  </>;
}
