import { z } from "zod";

export interface ProfileConnection { id: string; type: string; name: string; verified: boolean; url?: string }
export interface ProfileBadge { id: string; description: string; iconUrl: string }
export type Relationship = "none" | "friend" | "incoming" | "outgoing" | "blocked" | "self" | "unavailable";
export function connectionUrl(type: string, id: string, name: string): string | undefined {
  const user = encodeURIComponent(name);
  switch (type) {
    case "github": return `https://github.com/${user}`;
    case "twitch": return `https://www.twitch.tv/${user}`;
    case "youtube": return `https://www.youtube.com/channel/${encodeURIComponent(id)}`;
    case "twitter": return `https://x.com/${user}`;
    case "reddit": return `https://www.reddit.com/user/${user}`;
    case "steam": return /^\d+$/.test(id) ? `https://steamcommunity.com/profiles/${id}` : undefined;
    case "roblox": return /^\d+$/.test(id) ? `https://www.roblox.com/users/${id}/profile` : undefined;
    case "spotify": return `https://open.spotify.com/user/${encodeURIComponent(id)}`;
    case "bluesky": return `https://bsky.app/profile/${user}`;
    default: return undefined;
  }
}
const connection = z.object({ id: z.string().max(200), type: z.string().max(50), name: z.string().max(200), verified: z.boolean().optional(), visibility: z.number().optional() });
const badge = z.object({ id: z.string(), description: z.string().max(200), icon: z.string().regex(/^[a-f\d]{32}$/i) });
export const richProfileSchema = z.object({
  user: z.object({ id: z.string(), username: z.string(), global_name: z.string().nullish(), discriminator: z.string().optional(), avatar: z.string().nullish(),
    banner: z.string().nullish(), accent_color: z.number().nullish(), bio: z.string().nullish(), bot: z.boolean().optional() }),
  user_profile: z.object({ bio: z.string().nullish(), pronouns: z.string().nullish(), accent_color: z.number().int().min(0).max(16777215).nullish(), theme_colors: z.array(z.number().int().min(0).max(16777215)).max(2).nullish() }).nullish(),
  guild_member: z.unknown().optional(),
  connected_accounts: z.array(z.unknown()).max(100).optional(), badges: z.array(z.unknown()).max(50).optional(),
});
export function publicConnections(value: unknown[]): ProfileConnection[] {
  return value.flatMap(raw => { const parsed = connection.safeParse(raw); if (!parsed.success || parsed.data.visibility === 0) return [];
    const item = parsed.data; return [{ id: item.id, type: item.type, name: item.name, verified: item.verified === true, url: connectionUrl(item.type, item.id, item.name) }];
  });
}
export function profileBadges(value: unknown[]): ProfileBadge[] {
  return value.flatMap(raw => { const parsed = badge.safeParse(raw); return parsed.success ? [{ id: parsed.data.id, description: parsed.data.description,
    iconUrl: `https://cdn.discordapp.com/badge-icons/${parsed.data.icon}.png` }] : []; });
}
export function relationshipFor(value: unknown, userId: string): Relationship {
  const parsed = z.array(z.object({ id: z.string(), type: z.number() })).safeParse(value);
  if (!parsed.success) return "unavailable";
  const type = parsed.data.find(item => item.id === userId)?.type;
  return type === 1 ? "friend" : type === 2 ? "blocked" : type === 3 ? "incoming" : type === 4 ? "outgoing" : "none";
}
