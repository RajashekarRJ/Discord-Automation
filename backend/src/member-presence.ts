import { createHash } from "node:crypto";
import type { DiscordSession } from "./account-import.js";

export interface MemberPresence {
  status: "online" | "idle" | "dnd" | "offline" | "unknown";
  observedAt?: string; customStatus?: { text?: string; emoji?: string; emojiUrl?: string };
}
export interface PresenceSocket {
  readyState: number; send(data: string): void; close(): void;
  onmessage: ((event: { data: unknown }) => void) | null; onclose: (() => void) | null; onerror: (() => void) | null;
}
export type PresenceSocketFactory = (url: string) => PresenceSocket;
export function parsePresence(value: unknown): { userId: string; guildId?: string; presence: MemberPresence } | undefined {
  if (!value || typeof value !== "object") return;
  const p = value as Record<string, unknown>; const user = p.user as { id?: unknown } | undefined;
  const id = user?.id ?? p.user_id;
  if (typeof id !== "string" || !/^\d{5,22}$/.test(id) || !["online", "idle", "dnd", "offline", "invisible"].includes(String(p.status))) return;
  const activity = Array.isArray(p.activities) ? p.activities.find(a => a && typeof a === "object" && a.type === 4) : undefined;
  const emoji = activity?.emoji;
  return { userId: id, guildId: typeof p.guild_id === "string" ? p.guild_id : undefined, presence: {
    status: p.status === "invisible" ? "offline" : p.status as MemberPresence["status"], observedAt: new Date().toISOString(),
    ...(activity ? { customStatus: {
      text: typeof activity.state === "string" ? activity.state.slice(0, 500) : undefined,
      emoji: !emoji?.id && typeof emoji?.name === "string" ? emoji.name.slice(0, 100) : undefined,
      emojiUrl: typeof emoji?.id === "string" && /^\d{5,22}$/.test(emoji.id) ? `https://cdn.discordapp.com/emojis/${emoji.id}.${emoji.animated === true ? "gif" : "png"}?size=32` : undefined,
    } } : {}),
  } };
}
type Watch = { guildId?: string; value?: MemberPresence; requestedAt: number; listeners: Set<() => void> };
type Connection = { socket: PresenceSocket; fingerprint: string; touched: number; ready: boolean; watches: Map<string, Watch>; heartbeat?: ReturnType<typeof setInterval>; deadline?: ReturnType<typeof setTimeout>; sequence: number | null; acknowledged: boolean };

/** Only profiles currently being viewed are subscribed. No message, friend, or presence-setting commands are sent. */
export function createMemberPresence(factory: PresenceSocketFactory = url => new WebSocket(url) as unknown as PresenceSocket, waitMs = 1800) {
  const connections = new Map<string, Connection>(); const retryAt = new Map<string, number>(); let closed = false;
  function stop(id: string) {
    const c = connections.get(id); if (!c) return;
    connections.delete(id); clearInterval(c.heartbeat); clearTimeout(c.deadline);
    c.socket.onmessage = null; c.socket.onclose = null; c.socket.onerror = null;
    try { c.socket.close(); } catch {}
    for (const watch of c.watches.values()) { watch.value = undefined; for (const listener of watch.listeners) listener(); }
  }
  const idle = setInterval(() => { for (const [id, c] of connections) if (Date.now() - c.touched > 60000) stop(id); }, 10000); idle.unref();
  function request(c: Connection, id: string, watch: Watch) {
    if (!c.ready || c.socket.readyState !== 1 || !watch.guildId || Date.now() - watch.requestedAt < 10000) return;
    watch.requestedAt = Date.now();
    c.socket.send(JSON.stringify({ op: 8, d: { guild_id: watch.guildId, user_ids: [id], presences: true, nonce: `profile-${Date.now()}` } }));
  }
  function accept(c: Connection, raw: unknown, guildId?: string) {
    const parsed = parsePresence(raw); if (!parsed) return;
    const watch = c.watches.get(parsed.userId); if (!watch || (watch.guildId && (parsed.guildId ?? guildId) && watch.guildId !== (parsed.guildId ?? guildId))) return;
    watch.value = parsed.presence; for (const listener of watch.listeners) listener();
  }
  function start(accountId: string, session: DiscordSession, fingerprint: string) {
    if (connections.size >= 4) stop([...connections.entries()].sort((a, b) => a[1].touched - b[1].touched)[0][0]);
    const socket = factory("wss://gateway.discord.gg/?v=10&encoding=json");
    const c: Connection = { socket, fingerprint, touched: Date.now(), ready: false, watches: new Map(), sequence: null, acknowledged: true };
    connections.set(accountId, c);
    const fail = () => { retryAt.set(accountId, Date.now() + 30000); stop(accountId); };
    c.deadline = setTimeout(() => { if (!c.ready) fail(); }, 10000); c.deadline.unref();
    socket.onclose = fail; socket.onerror = fail;
    socket.onmessage = event => {
      try {
        if (typeof event.data !== "string" || event.data.length > 8 * 1024 * 1024) return;
        const payload = JSON.parse(event.data); if (typeof payload.s === "number") c.sequence = payload.s;
        if (payload.op === 10) {
          const ms = payload.d?.heartbeat_interval; if (!Number.isFinite(ms) || ms < 1000 || ms > 120000 || c.heartbeat) { fail(); return; }
          c.heartbeat = setInterval(() => { if (!c.acknowledged) { fail(); return; } c.acknowledged = false; socket.send(JSON.stringify({ op: 1, d: c.sequence })); }, ms); c.heartbeat.unref();
          const bot = session.authorization?.startsWith("Bot ");
          socket.send(JSON.stringify({ op: 2, d: { token: session.authorization?.replace(/^Bot /, ""),
            properties: { os: "windows", browser: "OrbitSentry", device: "OrbitSentry" }, compress: false, large_threshold: 50,
            ...(bot ? { intents: 259 } : {}) } }));
        } else if (payload.op === 11) c.acknowledged = true;
        else if (payload.op === 1) socket.send(JSON.stringify({ op: 1, d: c.sequence }));
        else if (payload.op === 7 || payload.op === 9) fail();
        else if (payload.op === 0) {
          const data = payload.d;
          if (payload.t === "READY") { c.ready = true; clearTimeout(c.deadline); for (const [id, watch] of c.watches) request(c, id, watch); }
          if (payload.t === "PRESENCE_UPDATE") accept(c, data);
          if (["READY", "READY_SUPPLEMENTAL", "GUILD_CREATE", "GUILD_MEMBERS_CHUNK"].includes(payload.t)) {
            if (Array.isArray(data?.presences)) for (const presence of data.presences) accept(c, presence, data.guild_id ?? data.id);
            if (Array.isArray(data?.guilds)) for (const guild of data.guilds) if (Array.isArray(guild?.presences)) for (const presence of guild.presences) accept(c, presence, guild.id);
            if (data?.merged_presences) for (const list of Object.values(data.merged_presences)) if (Array.isArray(list)) for (const presence of list.flat()) accept(c, presence);
          }
        }
      } catch { fail(); }
    };
    return c;
  }
  return {
    async get(accountId: string, session: DiscordSession, userId: string, guildId?: string): Promise<MemberPresence> {
      if (closed || !session.authorization || /^Bearer /i.test(session.authorization)) return { status: "unknown" };
      const fingerprint = createHash("sha256").update(session.authorization).digest("hex");
      let c = connections.get(accountId); if (c && c.fingerprint !== fingerprint) { stop(accountId); c = undefined; }
      if (!c && (retryAt.get(accountId) ?? 0) > Date.now()) return { status: "unknown" };
      try { c ??= start(accountId, session, fingerprint); } catch { return { status: "unknown" }; }
      c.touched = Date.now(); let watch = c.watches.get(userId);
      if (!watch || watch.guildId !== guildId) { watch = { guildId, requestedAt: 0, listeners: new Set() }; c.watches.set(userId, watch); }
      if (c.watches.size > 50) { const first = c.watches.keys().next().value; if (first && first !== userId) c.watches.delete(first); }
      request(c, userId, watch);
      if (!watch.value) await new Promise<void>(resolve => { const done = () => { clearTimeout(timer); watch!.listeners.delete(done); resolve(); }; const timer = setTimeout(done, waitMs); watch!.listeners.add(done); });
      return connections.get(accountId) === c && c.ready && watch.value ? watch.value : { status: "unknown" };
    },
    disconnect: stop,
    close() { closed = true; clearInterval(idle); for (const id of [...connections.keys()]) stop(id); retryAt.clear(); },
  };
}
