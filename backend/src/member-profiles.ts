import { z } from "zod";
import type { Types } from "mongoose";
import { Account } from "./models/domain.js";
import { decryptCredential } from "./credential-vault.js";
import { discordAvatarUrl } from "./discord-avatar.js";
import { discordReader, type DiscordReaderFactory } from "./discord-reader.js";
import type { DiscordSession } from "./account-import.js";
import { profileBadges, publicConnections, relationshipFor, richProfileSchema, type ProfileBadge, type ProfileConnection, type Relationship } from "./profile-details.js";
import type { createMemberPresence, MemberPresence } from "./member-presence.js";

const userSchema = z.object({ id: z.string(), username: z.string(), global_name: z.string().nullish(), discriminator: z.string().optional(), avatar: z.string().nullish(),
  banner: z.string().nullish(), accent_color: z.number().nullish(), bio: z.string().nullish(), bot: z.boolean().optional() });
const memberSchema = z.object({ nick: z.string().nullish(), avatar: z.string().nullish(), banner: z.string().nullish(), joined_at: z.string().nullish(), roles: z.array(z.string()).optional(), user: userSchema.optional() });
const rolesSchema = z.array(z.object({ id: z.string(), name: z.string(), color: z.number().optional(), position: z.number().optional(), unicode_emoji: z.string().nullish() }));
export interface MemberProfile {
  userId: string; displayName: string; username?: string; discriminator?: string; avatarUrl?: string; bannerUrl?: string; accentColor?: number; bio?: string; bot?: boolean;
  createdAt?: string; joinedAt?: string; roles: { id: string; name: string; color: number; emoji?: string }[]; rolesAvailable: boolean; source: "discord" | "indexed";
  connections: ProfileConnection[]; connectionsAvailable: boolean; badges: ProfileBadge[]; pronouns?: string; relationship: Relationship; presence?: MemberPresence;
}
export function profileCreatedAt(id: string) {
  try { const date = new Date(Number((BigInt(id) >> 22n) + 1420070400000n)); return Number.isFinite(date.getTime()) ? date.toISOString() : undefined; } catch { return undefined; }
}
function assetUrl(path: string, hash?: string | null, size = 256) {
  return hash && /^(?:a_)?[a-f0-9]{32}$/i.test(hash) ? `https://cdn.discordapp.com/${path}/${hash}.${hash.startsWith("a_") ? "gif" : "png"}?size=${size}` : undefined;
}
type Options = { userId: string; guildId?: string | null; accountIds: Types.ObjectId[]; fallback: { author: string; authorUsername?: string | null; authorDiscriminator?: string | null; authorAvatarHash?: string | null } };
export function createMemberProfiles(key?: string, readerFactory?: DiscordReaderFactory, presence?: ReturnType<typeof createMemberPresence>) {
  const cache = new Map<string, { profile: MemberProfile; expires: number }>();
  const pending = new Map<string, Promise<MemberProfile>>();
  const roles = new Map<string, { data: z.infer<typeof rolesSchema>; expires: number }>();
  const controllers = new Set<AbortController>();
  let closed = false;
  async function load(options: Options): Promise<MemberProfile> {
    const { userId, guildId, fallback } = options;
    const base: MemberProfile = { userId, displayName: fallback.author, username: fallback.authorUsername ?? undefined, discriminator: fallback.authorDiscriminator ?? undefined,
      avatarUrl: discordAvatarUrl({ id: userId, avatar: fallback.authorAvatarHash, discriminator: fallback.authorDiscriminator ?? "0" }), createdAt: profileCreatedAt(userId), roles: [], rolesAvailable: false, source: "indexed",
      connections: [], connectionsAvailable: false, badges: [], relationship: "unavailable" };
    if (!key || closed) return base;
    const accounts = await Account.find({ _id: { $in: options.accountIds }, removing: { $ne: true }, status: { $in: ["online", "idle"] }, encryptedCredential: { $exists: true } }).select("+encryptedCredential").limit(2).lean();
    const controller = new AbortController(); controllers.add(controller); const timer = setTimeout(() => controller.abort(), 6000);
    try {
      for (const account of accounts) {
        if (closed || controller.signal.aborted) break;
        try {
          const checkpoint = async () => { if (closed || controller.signal.aborted) throw new Error("Profile lookup stopped."); if (!await Account.exists({ _id: account._id, removing: { $ne: true }, encryptedCredential: account.encryptedCredential })) throw new Error("Connection changed."); };
          const session = JSON.parse(decryptCredential(account.encryptedCredential!, key)) as DiscordSession;
          const get = readerFactory ? readerFactory(session, checkpoint) : discordReader(session, checkpoint, 100, fetch, undefined, controller.signal);
          const [userResponse, memberResponse, richResponse, relationships] = await Promise.allSettled([get(`/users/${userId}`), guildId ? get(`/guilds/${guildId}/members/${userId}`) : Promise.resolve(null),
            get(`/users/${userId}/profile?with_mutual_guilds=false&with_mutual_friends=false${guildId ? `&guild_id=${guildId}` : ""}`), get("/users/@me/relationships")]);
          await checkpoint();
          const rich = richProfileSchema.safeParse(richResponse.status === "fulfilled" ? richResponse.value : null);
          const details = rich.success && rich.data.user.id === userId ? rich.data : undefined;
          const member = memberSchema.safeParse(memberResponse.status === "fulfilled" ? memberResponse.value : details?.guild_member);
          const user = userSchema.safeParse(details?.user ?? (userResponse.status === "fulfilled" ? userResponse.value : member.success ? member.data.user : null));
          if (user.success && user.data.id !== userId) continue;
          if (!user.success && !member?.success) continue;
          const u = user.success && user.data.id === userId ? user.data : undefined; const m = member?.success ? member.data : undefined;
          const result: MemberProfile = { ...base, source: "discord", displayName: m?.nick || u?.global_name || base.displayName, username: u?.username ?? base.username,
            discriminator: u?.discriminator ?? base.discriminator, avatarUrl: (guildId ? assetUrl(`guilds/${guildId}/users/${userId}/avatars`, m?.avatar) : undefined)
              ?? (u ? discordAvatarUrl({ id: userId, avatar: u.avatar, discriminator: u.discriminator }) : base.avatarUrl),
            bannerUrl: (guildId ? assetUrl(`guilds/${guildId}/users/${userId}/banners`, m?.banner, 512) : undefined) ?? assetUrl(`banners/${userId}`, u?.banner, 512),
            accentColor: details?.user_profile?.accent_color ?? (typeof u?.accent_color === "number" && u.accent_color >= 0 && u.accent_color <= 16777215 ? u.accent_color : details?.user_profile?.theme_colors?.[0]),
            bio: details?.user_profile?.bio ?? u?.bio ?? undefined, bot: u?.bot, pronouns: details?.user_profile?.pronouns ?? undefined,
            connections: publicConnections(details?.connected_accounts ?? []), connectionsAvailable: !!details && Array.isArray(details.connected_accounts), badges: profileBadges(details?.badges ?? []),
            relationship: account.providerUserId === userId ? "self" : relationshipFor(relationships.status === "fulfilled" ? relationships.value : null, userId),
            joinedAt: m?.joined_at && Number.isFinite(Date.parse(m.joined_at)) ? new Date(m.joined_at).toISOString() : undefined };
          if (m?.roles) {
            if (!m.roles.length) result.rolesAvailable = true;
            else if (guildId) {
              const roleKey = `${account._id}:${guildId}`;
              let guildRoles = roles.get(roleKey);
              if (!guildRoles || guildRoles.expires <= Date.now()) {
                const parsed = rolesSchema.safeParse(await get(`/guilds/${guildId}/roles`).catch(() => null));
                if (parsed.success) { guildRoles = { data: parsed.data, expires: Date.now() + 300000 }; if (roles.size > 1000) roles.clear(); roles.set(roleKey, guildRoles); }
              }
              if (guildRoles) {
                result.rolesAvailable = true;
                result.roles = guildRoles.data.filter((role) => m.roles!.includes(role.id)).sort((a, b) => (b.position ?? 0) - (a.position ?? 0)).map((role) => ({
                  id: role.id, name: role.name, color: role.color && role.color >= 0 && role.color <= 16777215 ? role.color : 0, emoji: role.unicode_emoji ?? undefined,
                }));
              }
            }
          }
          return result;
        } catch { /* Keep indexed identity readable when a connected account cannot fetch the live profile. */ }
      }
      return base;
    } finally { clearTimeout(timer); controllers.delete(controller); }
  }
  const get = async (options: Options) => {
    const cacheKey = `${options.guildId}:${options.userId}:${options.accountIds.map(String).sort().join(",")}`;
    const saved = cache.get(cacheKey);
    const withPresence = async (profile: MemberProfile): Promise<MemberProfile> => {
      if (!presence || !key || closed) return { ...profile, presence: { status: "unknown" } };
      const account = await Account.findOne({ _id: { $in: options.accountIds }, removing: { $ne: true }, status: { $in: ["online", "idle"] }, encryptedCredential: { $exists: true } }).select("+encryptedCredential").lean();
      if (!account?.encryptedCredential) return { ...profile, presence: { status: "unknown" } };
      try { return { ...profile, presence: await presence.get(String(account._id), JSON.parse(decryptCredential(account.encryptedCredential, key)) as DiscordSession, options.userId, options.guildId ?? undefined) }; }
      catch { return { ...profile, presence: { status: "unknown" } }; }
    };
    if (saved && saved.expires > Date.now()) return withPresence(saved.profile);
    if (!pending.has(cacheKey)) {
      const work = load(options).then((profile) => { if (cache.size > 1000) cache.clear(); cache.set(cacheKey, { profile, expires: Date.now() + 30000 }); return profile; }).finally(() => pending.delete(cacheKey));
      pending.set(cacheKey, work);
    }
    return withPresence(await pending.get(cacheKey)!);
  };
  return Object.assign(get, { invalidate: () => cache.clear(), disconnect: (id: string) => { cache.clear(); presence?.disconnect(id); },
    close: async () => { closed = true; presence?.close(); for (const controller of controllers) controller.abort(); await Promise.allSettled(pending.values()); } });
}
