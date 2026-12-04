import { z } from "zod";
import { DiscordReadError, type DiscordGet } from "./discord-reader.js";
import { messageContentShape } from "./message-content.js";

const snowflake = z.string().regex(/^\d{5,22}$/);
export const guildSchema = z.object({ id: snowflake, name: z.string().min(1), approximate_member_count: z.number().optional(), description: z.string().nullish(), icon: z.string().regex(/^(?:a_)?[a-f0-9]{32}$/i).nullish() });
export const channelSchema = z.object({ id: snowflake, name: z.string(), type: z.number().int(), parent_id: z.string().nullish(), topic: z.string().nullish(), last_message_id: snowflake.nullish(), position: z.number().optional(),
  message_count: z.number().int().nonnegative().optional(), thread_metadata: z.object({ archived: z.boolean(), archive_timestamp: z.string().optional() }).optional() });
export const messageSchema = z.object({ id: snowflake, author: z.object({ id: snowflake.optional(), username: z.string(), global_name: z.string().nullish(), avatar: z.string().regex(/^(?:a_)?[a-f0-9]{32}$/i).nullish(), discriminator: z.string().optional() }), content: z.string(), timestamp: z.string().refine((value) => Number.isFinite(Date.parse(value))), ...messageContentShape });
export type GuildData = z.infer<typeof guildSchema>;
export type ChannelData = z.infer<typeof channelSchema>;
export type MessageData = z.infer<typeof messageSchema>;
export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new DiscordReadError(502, "Discord returned an unexpected scan response.");
  return result.data;
}

/** Shared metadata discovery; never fetches channel history. */
export async function discoverGuilds(get: DiscordGet, checkpoint: () => Promise<void>): Promise<GuildData[]> {
  const guilds: GuildData[] = [];
  const seen = new Set<string>();
  let guildAfter = "";
  for (let page = 0; ; page++) {
    if (page >= 100) throw new DiscordReadError(400, "Server discovery exceeded the scan limit. Narrow the account's accessible servers.");
    await checkpoint();
    const batch = parse(z.array(guildSchema).max(200), await get(`/users/@me/guilds?limit=200&with_counts=true${guildAfter ? `&after=${guildAfter}` : ""}`));
    for (const guild of batch) {
      if (seen.has(guild.id)) throw new DiscordReadError(502, "Discord returned a repeated server page. Try scanning again.");
      seen.add(guild.id); guilds.push(guild);
    }
    if (batch.length < 200) break;
    guildAfter = batch[batch.length - 1].id;
  }
  return guilds;
}

