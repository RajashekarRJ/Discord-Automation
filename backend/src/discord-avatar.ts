import type { DiscordIdentity } from "./account-import.js";

export function discordServerIconUrl(id: string | null | undefined, icon: string | null | undefined): string | undefined {
  if (!id || !/^\d{5,22}$/.test(id) || !icon || !/^(?:a_)?[a-f0-9]{32}$/i.test(icon)) return undefined;
  return `https://cdn.discordapp.com/icons/${id}/${icon}.${icon.startsWith("a_") ? "gif" : "png"}?size=128`;
}

/** Discord CDN URLs contain public identity data only, never session credentials. */
export function discordAvatarUrl(identity: Pick<DiscordIdentity, "id" | "avatar" | "discriminator">): string {
  if (identity.avatar && /^(?:a_)?[a-f0-9]{32}$/i.test(identity.avatar)) {
    const format = identity.avatar.startsWith("a_") ? "gif" : "png";
    return `https://cdn.discordapp.com/avatars/${identity.id}/${identity.avatar}.${format}?size=128`;
  }
  const discriminator = identity.discriminator;
  const index = discriminator && /^\d{4}$/.test(discriminator) && discriminator !== "0000"
    ? Number(discriminator) % 5
    : Number((BigInt(identity.id) >> 22n) % 6n);
  return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
}
