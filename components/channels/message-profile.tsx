"use client";
import * as Dialog from "@radix-ui/react-dialog";
import { useCallback, useEffect, useRef, useState } from "react";
import { ExternalLink, Loader2, MessageCircle, MoreHorizontal, Server, UserCheck, UserRound, UserRoundPlus, X } from "lucide-react";
import { Avatar } from "@/components/ui/primitives";
import { DropdownMenu } from "@/components/ui/dropdown";
import { useApp } from "@/components/layout/providers";
import { api } from "@/lib/api";
import type { MemberProfile, Message } from "@/types";
import { ProfileConnections } from "./profile-connections";
import { ProfilePresence } from "./profile-presence";

export function MessageProfile({ message, onClose, channelId, serverName }: { message: Message | null; onClose: () => void; channelId: string; serverName?: string }) {
  const { toast } = useApp();
  const [profile, setProfile] = useState<MemberProfile | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [savedNote, setSavedNote] = useState("");
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [bannerFailed, setBannerFailed] = useState<string | null>(null);
  const [actorChoice, setActorChoice] = useState<{ channelId: string; userId: string; id: string } | null>(null);
  const [actionBusy, setActionBusy] = useState<"friend" | "message" | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [conversationUrl, setConversationUrl] = useState<string | null>(null);
  const generation = useRef(0);
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());
  const queued = useRef<string | null>(null);
  const requestNumber = useRef(0);
  const profileRevision = useRef(0);
  const actionInFlight = useRef(false);
  const userId = message?.authorId;
  const messageId = message?.providerMessageId;
  const actorId = actorChoice?.channelId === channelId && actorChoice.userId === userId ? actorChoice.id : undefined;
  useEffect(() => {
    const revision = ++generation.current;
    profileRevision.current++;
    setProfile(null); setLoadError(null); setNote(""); setSavedNote(""); setSaveState("idle"); queued.current = null;
    setActionBusy(null); setActionError(null); setConversationUrl(null);
    if (!userId || !channelId || !message) { setLoading(false); return; }
    setLoading(true);
    void saveQueue.current.catch(() => {}).then(() => api.getUserProfile(channelId, userId, actorId, messageId)).then((result) => {
      if (generation.current !== revision) return;
      setProfile(result.data); setNote(result.data.note); setSavedNote(result.data.note);
    }).catch((error) => { if (generation.current === revision) setLoadError(error instanceof Error ? error.message : "Profile details could not be loaded."); })
      .finally(() => { if (generation.current === revision) setLoading(false); });
    return () => { if (generation.current === revision) generation.current++; };
  }, [channelId, userId, !!message, actorId, messageId]);
  useEffect(() => {
    if (!userId || !profile?.actingAccountId) return;
    const revision = generation.current; const selected = profile.actingAccountId; let busy = false;
    const timer = setInterval(() => {
      if (busy || actionInFlight.current) return; busy = true; const version = profileRevision.current;
      void api.getUserProfile(channelId, userId, selected, messageId).then(result => {
        if (generation.current === revision && profileRevision.current === version) setProfile(result.data);
      }).catch(() => { if (generation.current === revision && profileRevision.current === version) setProfile(current => current ? { ...current, presence: { status: "unknown" } } : current); }).finally(() => { busy = false; });
    }, 10000);
    return () => clearInterval(timer);
  }, [channelId, userId, profile?.actingAccountId, messageId]);
  const saveNote = useCallback(() => {
    if (!profile || !userId || (note === savedNote && queued.current === null)) return saveQueue.current;
    const key = `${userId}:${note}`;
    if (queued.current === key) return saveQueue.current;
    queued.current = key;
    const revision = generation.current; const request = ++requestNumber.current; const value = note;
    setSaveState("saving");
    const work = saveQueue.current.catch(() => {}).then(() => api.saveUserNote(channelId, userId, value, messageId));
    saveQueue.current = work.then(() => {
      if (queued.current === key) queued.current = null;
      if (generation.current === revision && requestNumber.current === request) { setSavedNote(value); setSaveState("saved"); }
    }, (error) => {
      if (queued.current === key) queued.current = null;
      if (generation.current === revision) setSaveState("error");
      toast(error instanceof Error ? error.message : "Your private note could not be saved.", "danger");
    });
    return saveQueue.current;
  }, [profile, userId, channelId, note, savedNote, toast, messageId]);
  useEffect(() => { if (!profile || note === savedNote) return; const timer = setTimeout(() => { void saveNote(); }, 700); return () => clearTimeout(timer); }, [profile, note, savedNote, saveNote]);
  function close() { void saveNote(); onClose(); }
  async function act(action: "friend" | "message") {
    if (!profile?.actingAccountId || !userId || actionBusy) return;
    const revision = generation.current;
    profileRevision.current++;
    actionInFlight.current = true;
    const popup = action === "message" ? window.open("about:blank", "_blank") : null;
    if (popup) popup.opener = null;
    setActionBusy(action); setActionError(null);
    try {
      const result = await api.profileAction(channelId, userId, profile.actingAccountId, action, messageId);
      if (action === "message") {
        if (!result.data.url || !/^https:\/\/discord\.com\/channels\/@me\/\d{5,22}$/.test(result.data.url)) throw new Error("Discord did not return a conversation.");
        if (popup && !popup.closed) popup.location.replace(result.data.url);
        if (generation.current === revision) setConversationUrl(result.data.url);
      } else if (generation.current === revision && result.data.relationship) {
        setProfile(current => current ? { ...current, relationship: result.data.relationship! } : current);
        toast(result.data.relationship === "friend" ? "You are now friends." : "Friend request sent.");
      }
    } catch (error) {
      popup?.close();
      if (generation.current === revision) setActionError(error instanceof Error ? error.message : "Discord could not complete this action.");
    } finally { actionInFlight.current = false; if (generation.current === revision) setActionBusy(null); }
  }
  async function copy(value: string, label: string) {
    try { await navigator.clipboard.writeText(value); toast(`${label} copied`); } catch { toast(`Could not copy ${label.toLowerCase()}.`, "danger"); }
  }
  let createdAt = profile?.createdAt;
  if (!createdAt && userId && /^\d{5,22}$/.test(userId)) {
    const created = new Date(Number((BigInt(userId) >> 22n) + 1420070400000n)); if (Number.isFinite(created.getTime())) createdAt = created.toISOString();
  }
  const name = profile?.displayName ?? message?.author ?? "User";
  const username = profile?.username ?? message?.username;
  const discriminator = profile?.discriminator ?? message?.discriminator;
  const handle = username ? discriminator && !["0", "0000"].includes(discriminator) ? `${username}#${discriminator}` : username : undefined;
  const color = profile?.accentColor !== undefined ? `#${profile.accentColor.toString(16).padStart(6, "0")}` : undefined;
  const customStatus = profile?.presence?.customStatus;
  const relation = profile?.relationship;
  const friendLabel = relation === "friend" ? "Friends" : relation === "outgoing" ? "Request Sent" : relation === "incoming" ? "Accept Friend" : "Add Friend";
  const actor = profile?.accounts.find(account => account.id === profile.actingAccountId);
  const cannotAct = loading || !profile?.actingAccountId || !!actionBusy || relation === "self" || relation === "blocked";
  const dateLabel = (value: string) => new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  return <Dialog.Root open={!!message} onOpenChange={(open) => { if (!open) close(); }}><Dialog.Portal>
    <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--scrim)] data-[state=open]:animate-fade-in" />
    <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[min(760px,90dvh)] w-[calc(100%-2rem)] max-w-[400px] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-line bg-card text-fg shadow-pop outline-none data-[state=open]:animate-pop-in" aria-label="User profile">
      <Dialog.Description className="sr-only">Discord member details and a private note visible only to your administrator account.</Dialog.Description>
      <div className="relative h-[132px] rounded-t-2xl bg-field" style={color ? { backgroundColor: color } : undefined}>
        {profile?.bannerUrl && bannerFailed !== profile.bannerUrl && <img src={profile.bannerUrl} alt="Profile banner" className="h-full w-full rounded-t-2xl object-cover" referrerPolicy="no-referrer" onError={() => setBannerFailed(profile.bannerUrl!)} />}
        <button type="button" onClick={close} aria-label="Close profile" className="absolute right-3 top-3 rounded-full bg-black/35 p-1.5 text-white transition-colors hover:bg-black/55"><X className="h-4 w-4" /></button>
        <div className="absolute -bottom-[56px] left-5 rounded-full bg-card p-1.5"><span className="inline-flex overflow-hidden rounded-full"><Avatar name={name} src={profile?.avatarUrl ?? message?.avatarUrl} size={104} /></span><ProfilePresence presence={profile?.presence} /></div>
        {customStatus && (customStatus.text || customStatus.emoji || customStatus.emojiUrl) && <div className="absolute left-[146px] right-5 top-[124px] z-10 rounded-xl border border-line bg-surface px-3 py-2 text-[13px] text-fg shadow-soft" aria-label="Custom status">
          <span className="absolute -left-1.5 -top-1.5 h-3 w-3 rounded-full border border-line bg-surface" aria-hidden />
          <p className="break-words leading-[18px]">{customStatus.emojiUrl ? <img src={customStatus.emojiUrl} alt="Status emoji" className="mr-1 inline-block h-4 w-4 align-text-bottom" /> : customStatus.emoji ? <span className="mr-1">{customStatus.emoji}</span> : null}{customStatus.text}</p>
        </div>}
      </div>
      <div className="px-6 pb-7 pt-[68px]">
        <Dialog.Title className="break-words text-[22px] font-semibold leading-tight tracking-[-0.015em]">{name}{profile?.bot && <span className="ml-2 rounded bg-field px-1.5 py-0.5 align-middle text-[10px] font-medium text-muted">BOT</span>}</Dialog.Title>
        <div className="mt-1 flex flex-wrap items-center gap-2">{handle && <p className="break-all text-[13px] text-muted">{handle}</p>}{!!profile?.badges.length && <span className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-1 py-0.5">{profile.badges.map(badge => <img key={badge.id} src={badge.iconUrl} title={badge.description} alt={badge.description} className="h-[18px] w-[18px] object-contain" />)}</span>}</div>
        {profile?.pronouns && <p className="mt-1 text-xs text-subtle">{profile.pronouns}</p>}
        {!!profile?.accounts.length && <div className="mt-4 flex items-center gap-2 text-xs text-muted">{actor?.avatarUrl && <Avatar name={actor.name} src={actor.avatarUrl} size={18} />}{profile.accounts.length > 1 ? <><label htmlFor="profile-actor" className="shrink-0">Act as</label><select id="profile-actor" aria-label="Act as account" disabled={!!actionBusy} value={profile.actingAccountId ?? ""} onChange={event => { void saveNote(); setActorChoice({ channelId, userId: userId!, id: event.target.value }); }} className="field h-8 min-w-0 flex-1 text-[13px]">{profile.accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}</select></> : <span>Acting as {actor?.name}</span>}</div>}
        {userId && <div className="mt-5 flex items-center gap-2"><button type="button" onClick={() => void act("friend")} disabled={cannotAct || profile?.bot || relation === "friend" || relation === "outgoing"} title={actor ? `${friendLabel} as ${actor.name}` : "Choose a connected account"} className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg bg-brand px-3 text-[13px] font-medium text-onbrand shadow-soft transition-colors hover:bg-brand-hover disabled:cursor-default disabled:opacity-55">{actionBusy === "friend" ? <Loader2 className="h-4 w-4 animate-spin" /> : relation === "friend" ? <UserCheck className="h-4 w-4" /> : <UserRoundPlus className="h-4 w-4" />}{friendLabel}</button><button type="button" aria-label="Message" title={actor ? `Message as ${actor.name}` : "Choose a connected account"} disabled={cannotAct} onClick={() => void act("message")} className="flex h-8 w-9 items-center justify-center rounded-lg border border-line bg-card text-fg shadow-soft transition-colors hover:bg-surface disabled:opacity-50">{actionBusy === "message" ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessageCircle className="h-4 w-4" />}</button><DropdownMenu trigger={<button aria-label="More profile actions" className="flex h-8 w-9 items-center justify-center rounded-lg border border-line bg-card text-fg shadow-soft transition-colors hover:bg-surface"><MoreHorizontal className="h-4 w-4" /></button>} items={[{ label: "Open in Discord", onSelect: () => { window.open(`https://discord.com/users/${userId}`, "_blank", "noopener,noreferrer"); } }, { label: "Copy user ID", onSelect: () => void copy(userId, "User ID") }, { label: "Copy profile link", onSelect: () => void copy(`https://discord.com/users/${userId}`, "Profile link") }]} /></div>}
        {actionError && <p role="alert" className="mt-3 text-xs text-danger">{actionError}</p>}
        {conversationUrl && <a href={conversationUrl} target="_blank" rel="noopener noreferrer" className="link mt-3 inline-flex items-center gap-1 text-xs">Open conversation<ExternalLink className="h-3 w-3" /></a>}
        {profile?.bio && <p className="mt-5 whitespace-pre-wrap break-words border-t border-line/70 pt-4 text-sm leading-relaxed">{profile.bio}</p>}
        {loading && <p role="status" className="mt-4 text-xs text-subtle">Loading Discord member details…</p>}
        {loadError && <p role="alert" className="mt-4 text-xs text-warn">{loadError}</p>}
        <div className="mt-6"><h3 className="eyebrow mb-2">Member since</h3><div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px]">{createdAt && <span className="inline-flex items-center gap-1.5" title="Discord account created"><UserRound className="h-3.5 w-3.5 text-subtle" />{dateLabel(createdAt)}</span>}{profile?.joinedAt && <span className="inline-flex items-center gap-1.5" title={`Joined ${serverName ?? "this server"}`}><Server className="h-3.5 w-3.5 text-subtle" />{dateLabel(profile.joinedAt)}</span>}</div></div>
        {!!profile?.roles.length && <div className="mt-6"><h3 className="eyebrow mb-2">Roles</h3><div className="flex flex-wrap gap-1.5">{profile.roles.map((role) => <span key={role.id} className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-1.5 py-1 text-xs leading-none">{role.emoji ? <span>{role.emoji}</span> : <span className="h-3 w-3 rounded-full" style={{ background: role.color ? `#${role.color.toString(16).padStart(6, "0")}` : "rgb(var(--subtle))" }} />}{role.name}</span>)}</div></div>}
        {profile && <ProfileConnections profile={profile} />}
        <div className="mt-6"><label htmlFor="profile-note" className="eyebrow mb-1.5 block">Note <span className="normal-case tracking-normal">· only visible to you</span></label><textarea id="profile-note" maxLength={2000} rows={2} disabled={!profile} value={note} onChange={(event) => setNote(event.target.value)} onBlur={() => { void saveNote(); }} placeholder={loading ? "Loading your private note…" : "Click to add a note"} className="w-full resize-none rounded-lg border border-transparent bg-transparent px-2 py-1.5 text-[13px] outline-none transition-colors placeholder:text-subtle hover:border-line focus:border-brand/50 focus:bg-input focus:ring-[3px] focus:ring-brand/15 disabled:opacity-50" /><div className="mt-1 flex items-center justify-between text-2xs text-subtle"><span>{saveState === "saving" ? "Saving…" : saveState === "saved" && note === savedNote ? "Saved privately" : saveState === "error" ? "Save failed" : ""}</span>{saveState === "error" && <button className="text-warn underline" onClick={() => void saveNote()}>Retry</button>}</div></div>
      </div>
    </Dialog.Content>
  </Dialog.Portal></Dialog.Root>;
}
