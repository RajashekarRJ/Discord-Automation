"use client";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowLeft, Hash, Lock, RefreshCw, Users } from "lucide-react";
import { api } from "@/lib/api";
import { useAsync } from "@/lib/use-async";
import { useChannelMessages } from "@/lib/use-channel-messages";
import { useLiveUpdates } from "@/lib/live-updates";
import { messageKey } from "@/lib/message-history";
import { cn } from "@/lib/utils";
import { PageHeader, AsyncBoundary, EmptyState, Segmented, Avatar, SearchInput } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { ChannelList } from "@/components/channels/channel-list";
import { MessageContent } from "@/components/channels/message-content";
import { MessageProfile } from "@/components/channels/message-profile";
import { ServerPicker } from "@/components/channels/server-picker";
import { ServerIcon } from "@/components/servers/server-card";
import { ForumPosts } from "@/components/channels/forum-posts";
import type { Channel, Message } from "@/types";

const dayFormat = new Intl.DateTimeFormat(undefined, { month: "long", day: "numeric", year: "numeric" });
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });

export default function ChannelsPage() {
  const [cid, setCid] = useState("");
  const [sid, setSid] = useState("");
  const [query, setQuery] = useState("");
  const [panel, setPanel] = useState<"channels" | "messages">("messages");
  const [profile, setProfile] = useState<Message | null>(null);
  const [authorsOpen, setAuthorsOpen] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const [post, setPost] = useState<Channel | null>(null);
  const [forumRefresh, setForumRefresh] = useState(0);
  const servers = useAsync(api.getServers);
  const accounts = useAsync(api.getAccounts);
  const accountById = useMemo(() => new Map((accounts.data ?? []).map((account) => [account.id, account])), [accounts.data]);
  useEffect(() => { const params = new URLSearchParams(window.location.search); if (params.get("server")) setSid(params.get("server")!); if (params.get("channel")) setCid(params.get("channel")!); }, []);
  const server = servers.data?.find((entry) => entry.id === sid || entry.membershipIds?.includes(sid)) ?? servers.data?.[0];
  const serverId = server?.id ?? "";
  const chans = useAsync(() => api.getChannels(serverId), [serverId]);
  const channelSignature = (chans.data ?? []).map((entry) => `${entry.id}:${entry.providerChannelId}:${entry.name}`).join("|");
  const mentionChannels = useMemo(() => chans.data ?? [], [channelSignature]);
  const channelRows = (chans.data ?? []).filter((channel) => !channel.restricted && (channel.serverId === serverId || server?.membershipIds?.includes(channel.serverId)));
  useLiveUpdates(event => { if (event.type === "channels") chans.reload(); });
  const deepLink = useAsync(() => /^[a-f\d]{24}$/i.test(cid) ? api.getChannelInfo(cid) : Promise.resolve({ data: null, demo: false }), [cid]);
  const linkedPost = /^[a-f\d]{24}$/i.test(cid) && deepLink.data && (deepLink.data.serverId === serverId || server?.membershipIds?.includes(deepLink.data.serverId)) ? deepLink.data : null;
  const navigationChannel = channelRows.find((entry) => entry.id === cid || entry.providerChannelId === cid)
    ?? channelRows.find(entry => [15, 16].includes(entry.type ?? -1) && entry.providerChannelId === linkedPost?.parentProviderChannelId) ?? channelRows[0];
  const forum = navigationChannel && [15, 16].includes(navigationChannel.type ?? -1) ? navigationChannel : undefined;
  const selectedPost = forum ? (post?.parentProviderChannelId === forum.providerChannelId ? post : linkedPost?.parentProviderChannelId === forum.providerChannelId ? linkedPost : null) : null;
  const channel = selectedPost ?? navigationChannel;
  const channelId = channel?.id ?? "";
  const msgs = useChannelMessages(forum && !selectedPost ? "" : channelId, !!channel?.restricted, server?.accountIds ?? (server ? [server.accountId] : []));
  useEffect(() => { setPost(null); }, [navigationChannel?.providerChannelId ?? navigationChannel?.id]);
  const authors = [...new Map(msgs.messages.map((message) => [message.authorId ?? `name:${message.author}`, message])).values()];
  const scroll = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const initialized = useRef<string | null>(null);
  const olderAnchor = useRef<{ top: number; height: number } | null>(null);
  useEffect(() => { initialized.current = null; olderAnchor.current = null; stickToBottom.current = true; setAtBottom(true); setProfile(null); }, [channelId]);
  useLayoutEffect(() => {
    const element = scroll.current;
    if (!element || msgs.loading || !msgs.messages.length) return;
    if (olderAnchor.current && !msgs.loadingOlder) {
      element.scrollTop = olderAnchor.current.top + element.scrollHeight - olderAnchor.current.height;
      olderAnchor.current = null;
    } else if (!olderAnchor.current && (initialized.current !== channelId || stickToBottom.current)) element.scrollTop = element.scrollHeight;
    initialized.current = channelId;
  }, [channelId, msgs.messages, msgs.loading, msgs.loadingOlder]);
  const openProfile = useCallback((message: Message) => { setAuthorsOpen(false); setProfile(message); }, []);
  const refresh = () => { servers.reload(); accounts.reload(); chans.reload(); setForumRefresh(value => value + 1); void msgs.refresh(true); };
  useEffect(() => { const timer = setInterval(() => { servers.reload(); accounts.reload(); chans.reload(); }, 30000); return () => clearInterval(timer); }, [servers.reload, accounts.reload, chans.reload]);
  function earlier() {
    if (msgs.loadingOlder) return;
    const element = scroll.current;
    if (element) olderAnchor.current = { top: element.scrollTop, height: element.scrollHeight };
    stickToBottom.current = false;
    void msgs.loadOlder();
  }
  // Images and embeds without fixed dimensions grow the feed after it first scrolls; stay at the newest message if the reader was already there.
  function keepPinned() { const element = scroll.current; if (element && stickToBottom.current && !olderAnchor.current) element.scrollTop = element.scrollHeight; }
  function latest() { if (scroll.current) scroll.current.scrollTo({ top: scroll.current.scrollHeight, behavior: "smooth" }); stickToBottom.current = true; setAtBottom(true); }

  return <>
    <PageHeader title="Channels" subtitle="Read conversations directly from Discord. Scans and MongoDB storage keep only the last 24 hours."
      actions={<Button onClick={refresh} loading={msgs.refreshing}>{!msgs.refreshing && <RefreshCw />}Refresh</Button>} />
    <div className="mb-4 lg:hidden"><Segmented value={panel} onChange={setPanel} options={[{ value: "channels", label: "Channels" }, { value: "messages", label: "Messages" }]} /></div>
    <div className="panel grid overflow-hidden lg:h-[calc(100dvh-252px)] lg:min-h-[560px] lg:grid-cols-[256px_minmax(0,1fr)]">
      <aside aria-label="Channel navigation" className={cn("min-w-0 flex-col bg-surface/70 p-3 lg:flex lg:min-h-0 lg:border-r lg:border-line", panel !== "channels" ? "hidden" : "flex")}>
        <ServerPicker servers={servers.data ?? []} accounts={accountById} selected={server} loading={servers.loading} onSelect={(id) => { setSid(id); setCid(""); }} />
        {accounts.error && <p role="status" className="mb-3 text-2xs text-warn">Account avatars could not load. <button type="button" className="underline" onClick={accounts.reload}>Retry</button></p>}
        <SearchInput value={query} onChange={setQuery} placeholder="Search channels…" />
        <AsyncBoundary loading={servers.loading} error={servers.error} onRetry={servers.reload} rows={3}><div className="-mx-1 mt-3 max-h-[60dvh] min-h-0 flex-1 overflow-y-auto px-1 lg:max-h-none"><ChannelList channels={channelRows} loading={chans.loading} error={chans.error} onRetry={chans.reload} query={query} activeId={navigationChannel?.id ?? ""} onSelect={(id) => { setPost(null); setCid(channelRows.find(entry => entry.id === id)?.providerChannelId ?? id); setPanel("messages"); }} /></div></AsyncBoundary>
      </aside>
      <section aria-label="Messages" className={cn("min-w-0 flex-col lg:flex lg:min-h-0", panel !== "messages" ? "hidden" : "flex")}>
        {forum && <div className={cn("min-h-0 flex-1 flex-col", selectedPost ? "hidden" : "flex")}><ForumPosts key={forum.providerChannelId ?? forum.id} forum={forum} serverName={server?.name} refreshKey={forumRefresh} onSelect={setPost} /></div>}
        {(!forum || selectedPost) && <>
        {forum && selectedPost && <div className="shrink-0 border-b border-line px-3 py-1.5"><Button size="sm" variant="ghost" onClick={() => { setPost(null); setCid(forum.providerChannelId ?? forum.id); }}><ArrowLeft />Back to {forum.name}</Button></div>}
        <header className="shrink-0 border-b border-line px-5 pb-3 pt-4"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><h2 className="flex items-center gap-1.5 text-[16px] font-semibold tracking-[-0.005em]">{channel?.restricted ? <Lock className="h-4 w-4 shrink-0 text-subtle" /> : <Hash className="h-4 w-4 shrink-0 text-subtle" />}<span className="break-words">{channel?.name ?? "Select a channel"}</span></h2><div className="mt-1 flex items-center gap-1.5 text-xs text-muted">{server && <ServerIcon server={server} size={16} />}<span className="break-words">{server?.name}{msgs.messages.length ? <span className="tabular-nums text-subtle"> · {msgs.messages.length.toLocaleString()} messages loaded</span> : ""}</span></div></div><Button size="sm" variant="ghost" onClick={() => setAuthorsOpen(true)}><Users />Authors <span className="tabular-nums text-subtle">{authors.length}</span></Button></div>
          {channel?.description && <p className="mt-2 max-w-3xl text-[13px] leading-relaxed text-muted">{channel.description}</p>}
          <div className="mt-2 flex flex-wrap justify-between gap-2 text-2xs text-subtle"><span>Discord history · read-only · older messages aren’t saved</span><span>{msgs.refreshing ? "Checking new messages…" : msgs.updatedAt ? `Updated ${new Date(msgs.updatedAt).toLocaleTimeString()} · updates automatically` : ""}</span></div>
        </header>
        {msgs.error && msgs.messages.length > 0 && <div role="alert" className="flex shrink-0 items-center justify-between gap-2 border-b border-warn/20 bg-warn/[0.06] px-5 py-2 text-xs text-warn"><span>{msgs.error}</span><Button size="sm" onClick={() => void msgs.refresh()}>Retry</Button></div>}
        <div ref={scroll} data-message-scroll onLoadCapture={keepPinned} className="max-h-[70dvh] min-h-[360px] overflow-y-auto overscroll-contain px-3 py-3 [overflow-anchor:none] sm:px-4 lg:max-h-none lg:min-h-0 lg:flex-1" onScroll={() => { const element = scroll.current; if (!element) return; const bottom = element.scrollHeight - element.scrollTop - element.clientHeight < 80; stickToBottom.current = bottom; setAtBottom(bottom); if (element.scrollTop < 40 && initialized.current === channelId && msgs.hasOlder && !msgs.loadingOlder) earlier(); }}>
          {channel?.restricted ? <EmptyState variant="denied" title="Permission denied" text="This channel is inaccessible with the connected accounts' current permissions." /> : <AsyncBoundary loading={servers.loading || chans.loading || msgs.loading} error={servers.error || chans.error || (msgs.messages.length ? null : msgs.error)} onRetry={refresh} rows={5}>
            {!channel ? <EmptyState title="No channels available" text="Choose another server or wait for its structure to be mapped." /> : !msgs.messages.length ? <EmptyState variant="nodata"
              title="No messages returned"
              text="Discord returned no readable messages for this conversation. Access to earlier messages depends on the connected accounts’ Read Message History permission." /> : <>
              <div className="mb-2 flex flex-col items-center gap-2 pb-2 pt-1">
                {msgs.hasOlder ? <Button size="sm" onClick={earlier} loading={msgs.loadingOlder}>Load earlier messages</Button> : <span className="rounded-full bg-field px-2.5 py-1 text-2xs text-subtle">Start of available history</span>}
                {msgs.olderError && <p role="alert" className="text-xs text-warn">{msgs.olderError}</p>}
              </div>
              {msgs.messages.map((message, index) => {
                const day = dayFormat.format(new Date(message.time));
                const previous = index ? dayFormat.format(new Date(msgs.messages[index - 1].time)) : undefined;
                return <div key={messageKey(message)}>{day !== previous && <div className="my-4 flex items-center gap-3 px-2 text-2xs font-medium text-subtle"><span className="h-px flex-1 bg-line" /><time dateTime={message.time}>{day}</time><span className="h-px flex-1 bg-line" /></div>}<MessageRow message={message} channels={mentionChannels} guildId={server?.providerGuildId} onProfile={openProfile} /></div>;
              })}
            </>}
          </AsyncBoundary>}
        </div>
        {!atBottom && msgs.messages.length > 0 && <div className="pointer-events-none relative h-0 shrink-0"><Button size="sm" className="pointer-events-auto absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full pl-3 pr-3.5 shadow-pop" onClick={latest}><ArrowDown />Jump to latest</Button></div>}
        </>}
      </section>
    </div>
    <Modal open={authorsOpen} onOpenChange={setAuthorsOpen} title="Message authors" description={`${authors.length} authors in the ${msgs.messages.length} loaded messages.`}>
      <div className="-mx-2 max-h-96 space-y-px overflow-y-auto">{authors.map((message) => <button key={message.authorId ?? message.author} onClick={() => openProfile(message)} className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-hover/70"><Avatar name={message.author} src={message.avatarUrl} size={34} /><div className="min-w-0"><div className="truncate text-sm font-medium">{message.author}</div>{message.username && <p className="truncate text-xs text-subtle">@{message.username}</p>}</div></button>)}</div>
      {!authors.length && <p className="py-5 text-sm text-muted">Authors appear as messages load.</p>}
    </Modal>
    <MessageProfile message={profile} onClose={() => setProfile(null)} channelId={channelId} serverName={server?.name} />
  </>;
}

const MessageRow = memo(function MessageRow({ message, channels, guildId, onProfile }: { message: Message; channels: Channel[]; guildId?: string; onProfile: (message: Message) => void }) {
  return <article data-message-id={messageKey(message)} className="flex min-w-0 gap-3 rounded-lg px-2 py-2.5 transition-colors hover:bg-surface">
    <button type="button" className="mt-0.5 h-9 w-9 shrink-0 rounded-full transition-opacity hover:opacity-85" aria-label={`View ${message.author}'s profile`} onClick={() => onProfile(message)}><Avatar name={message.author} src={message.avatarUrl} size={36} /></button>
    <div className="min-w-0 flex-1"><div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5"><button type="button" onClick={() => onProfile(message)} className="break-words text-sm font-semibold underline-offset-2 hover:underline">{message.author}</button><time dateTime={message.time} title={new Date(message.time).toLocaleString()} className="text-2xs tabular-nums text-subtle">{timeFormat.format(new Date(message.time))}</time>{message.editedAt && <span title={new Date(message.editedAt).toLocaleString()} className="text-2xs text-subtle">(edited)</span>}</div>
      <MessageContent message={message} channels={channels} guildId={guildId} />
    </div>
  </article>;
});
