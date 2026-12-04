import { z } from "zod";

const image = z.object({ url: z.string().optional(), proxy_url: z.string().optional() }).nullish();
export const messageContentShape = {
  type: z.number().int().optional(), edited_timestamp: z.string().nullish(),
  mentions: z.array(z.object({ id: z.string(), username: z.string(), global_name: z.string().nullish() })).max(100).optional(),
  attachments: z.array(z.object({ id: z.string(), filename: z.string(), url: z.string(), proxy_url: z.string().optional(), content_type: z.string().nullish(),
    size: z.number().optional(), width: z.number().nullish(), height: z.number().nullish() })).max(100).optional(),
  embeds: z.array(z.object({ title: z.string().optional(), description: z.string().optional(), url: z.string().optional(), color: z.number().optional(),
    image, thumbnail: image, author: z.object({ name: z.string().optional() }).nullish(), footer: z.object({ text: z.string().optional() }).nullish(),
    fields: z.array(z.object({ name: z.string(), value: z.string(), inline: z.boolean().optional() })).max(25).optional() })).max(100).optional(),
};
const contentSchema = z.object(messageContentShape);
export function messageHttpUrl(value?: string | null) {
  if (!value) return undefined;
  try { const url = new URL(value); return ["https:", "http:"].includes(url.protocol) ? value : undefined; } catch { return undefined; }
}
export function messageContentNeedsRefresh(message: { contentVersion?: number | null; attachments?: { url?: string | null }[] | null; embeds?: { imageUrl?: string | null; thumbnailUrl?: string | null }[] | null }, now = Date.now()) {
  if (message.contentVersion !== 1) return true;
  const urls = [...(message.attachments ?? []).map((file) => file.url), ...(message.embeds ?? []).flatMap((embed) => [embed.imageUrl, embed.thumbnailUrl])];
  return urls.some((value) => {
    if (!value) return false;
    try { const url = new URL(value); const expiry = url.searchParams.get("ex"); return (url.hostname.endsWith(".discordapp.com") || url.hostname.endsWith(".discordapp.net")) && !!expiry && /^[a-f\d]{1,12}$/i.test(expiry) && parseInt(expiry, 16) * 1000 <= now + 60000; } catch { return false; }
  });
}
export function messageContentFields(message: z.infer<typeof contentSchema>) {
  return { contentVersion: 1, messageType: message.type ?? 0,
    editedAt: message.edited_timestamp && Number.isFinite(Date.parse(message.edited_timestamp)) ? new Date(message.edited_timestamp) : null,
    mentions: (message.mentions ?? []).map((user) => ({ id: user.id, name: user.global_name || user.username })),
    attachments: (message.attachments ?? []).filter((file) => messageHttpUrl(file.url)).map((file) => ({ id: file.id, name: file.filename,
      url: file.url, proxyUrl: messageHttpUrl(file.proxy_url), contentType: file.content_type ?? undefined, size: file.size, width: file.width ?? undefined, height: file.height ?? undefined })),
    embeds: (message.embeds ?? []).map((embed) => ({ title: embed.title, description: embed.description, url: messageHttpUrl(embed.url), color: embed.color,
      author: embed.author?.name, footer: embed.footer?.text, imageUrl: messageHttpUrl(embed.image?.proxy_url) ?? messageHttpUrl(embed.image?.url),
      thumbnailUrl: messageHttpUrl(embed.thumbnail?.proxy_url) ?? messageHttpUrl(embed.thumbnail?.url), fields: embed.fields ?? [] })),
  };
}
