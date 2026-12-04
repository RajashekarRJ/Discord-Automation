"use client";
import { memo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { visit, SKIP } from "unist-util-visit";
import type { Root, PhrasingContent } from "mdast";
import type { Parent } from "unist";
import { FileText } from "lucide-react";
import type { Message } from "@/types";

type Context = { mentions?: Message["mentions"]; channels?: { providerChannelId?: string; name: string }[]; guildId?: string };
export function safeMessageLink(value?: string) {
  if (!value) return undefined;
  try { return ["https:", "http:"].includes(new URL(value).protocol) ? value : undefined; } catch { return undefined; }
}
export function trustedMessageImage(value?: string) {
  const link = safeMessageLink(value);
  if (!link) return undefined;
  const url = new URL(link);
  return url.protocol === "https:" && (url.hostname === "cdn.discordapp.com" || url.hostname === "media.discordapp.net" || url.hostname.endsWith(".discordapp.net")) ? link : undefined;
}
function remarkDiscord(options: Context) {
  return (tree: Root) => {
    visit(tree, "text", (node, index, parent) => {
      if (index === undefined || !parent || ["link", "linkReference"].includes(parent.type)) return;
      const expression = /\|\|[^|\n]+\|\||<a?:[A-Za-z0-9_]+:\d{5,22}>|<@!?\d{5,22}>|<@&\d{5,22}>|<#\d{5,22}>|<t:\d{1,13}(?::[tTdDfFR])?>/g;
      const parts: PhrasingContent[] = []; let offset = 0;
      for (const match of node.value.matchAll(expression)) {
        if (match.index! > offset) parts.push({ type: "text", value: node.value.slice(offset, match.index) });
        const value = match[0];
        if (value.startsWith("||")) parts.push({ type: "link", url: "#discord-spoiler", children: [{ type: "text", value: value.slice(2, -2) }] });
        else if (/^<a?:/.test(value)) {
          const [, animated, name, id] = value.match(/^<(a?):([^:]+):(\d+)>$/)!;
          parts.push({ type: "image", url: `https://cdn.discordapp.com/emojis/${id}.${animated ? "gif" : "png"}?size=32`, alt: `:${name}:` });
        } else if (value.startsWith("<#")) {
          const id = value.slice(2, -1); const label = `#${options.channels?.find((channel) => channel.providerChannelId === id)?.name ?? "channel"}`;
          parts.push(options.guildId ? { type: "link", url: `https://discord.com/channels/${options.guildId}/${id}`, children: [{ type: "text", value: label }] } : { type: "text", value: label });
        } else if (value.startsWith("<@&")) parts.push({ type: "text", value: "@role" });
        else if (value.startsWith("<@")) {
          const id = value.replace(/\D/g, ""); const label = `@${options.mentions?.find((user) => user.id === id)?.name ?? "user"}`;
          parts.push({ type: "link", url: `https://discord.com/users/${id}`, children: [{ type: "text", value: label }] });
        } else {
          const date = new Date(Number(value.split(":")[1]) * 1000);
          parts.push({ type: "text", value: Number.isFinite(date.getTime()) ? date.toLocaleString() : value });
        }
        offset = match.index! + value.length;
      }
      if (!parts.length) return;
      if (offset < node.value.length) parts.push({ type: "text", value: node.value.slice(offset) });
      (parent as Parent).children.splice(index, 1, ...parts);
      return [SKIP, index + parts.length];
    });
  };
}
function Spoiler({ children }: { children: React.ReactNode }) {
  const [revealed, setRevealed] = useState(false);
  return <button type="button" aria-label={revealed ? "Hide spoiler" : "Reveal spoiler"} aria-pressed={revealed} onClick={() => setRevealed(!revealed)} className={`rounded px-1 align-baseline transition-colors ${revealed ? "bg-field" : "bg-fg/80 hover:bg-fg/70"}`}><span className={revealed ? "" : "invisible"}>{children}</span></button>;
}
export function MessageMarkdown({ text, context }: { text: string; context?: Context }) {
  return <ReactMarkdown skipHtml remarkPlugins={[remarkGfm, [remarkDiscord, context ?? {}]]} components={{
    p: ({ children }) => <p className="mb-2 whitespace-pre-wrap break-words leading-[1.6] last:mb-0">{children}</p>,
    a: ({ href, children }) => href === "#discord-spoiler" ? <Spoiler>{children}</Spoiler> : safeMessageLink(href) ? <a href={href} target="_blank" rel="noopener noreferrer" className="break-all text-brand underline decoration-brand/30 underline-offset-2 transition-colors hover:decoration-brand">{children}</a> : <span>{children}</span>,
    img: ({ src, alt }) => typeof src === "string" && trustedMessageImage(src) ? <img src={src} alt={alt ?? "Message image"} loading="lazy" referrerPolicy="no-referrer" className={src.includes("/emojis/") ? "inline-block h-[1.375em] w-[1.375em] align-text-bottom object-contain" : "my-2 max-h-72 max-w-full rounded-lg object-contain"} /> : typeof src === "string" && safeMessageLink(src) ? <a href={src} target="_blank" rel="noopener noreferrer" className="text-brand underline">{alt || "Open image"}</a> : null,
    pre: ({ children }) => <pre className="my-2 max-w-full overflow-x-auto rounded-lg border border-line bg-surface p-3 font-mono text-xs leading-5 [&_code]:border-0 [&_code]:bg-transparent [&_code]:p-0">{children}</pre>,
    code: ({ children, className }) => <code className={`rounded border border-line/70 bg-surface px-1 py-px font-mono text-[0.86em] ${className ?? ""}`}>{children}</code>,
    blockquote: ({ children }) => <blockquote className="my-2 border-l-[3px] border-line pl-3 text-muted">{children}</blockquote>,
    ul: ({ children }) => <ul className="my-2 list-disc space-y-1 pl-5">{children}</ul>,
    ol: ({ children }) => <ol className="my-2 list-decimal space-y-1 pl-5">{children}</ol>,
    h1: ({ children }) => <h3 className="my-2 text-xl font-semibold">{children}</h3>,
    h2: ({ children }) => <h3 className="my-2 text-lg font-semibold">{children}</h3>,
    h3: ({ children }) => <h3 className="my-2 font-semibold">{children}</h3>,
    table: ({ children }) => <div className="my-2 overflow-x-auto rounded-lg border border-line"><table className="tbl w-full text-xs">{children}</table></div>,
    hr: () => <hr className="my-3 border-line/60" />,
  }}>{text}</ReactMarkdown>;
}
function Attachment({ file }: { file: NonNullable<Message["attachments"]>[number] }) {
  const [failed, setFailed] = useState<string | null>(null);
  const link = safeMessageLink(file.url);
  if (!link) return null;
  const preview = trustedMessageImage(file.proxyUrl) ?? trustedMessageImage(file.url);
  const image = file.contentType?.startsWith("image/") || /\.(png|jpe?g|gif|webp|avif)(?:\?|$)/i.test(file.name);
  return <div className="mt-3 max-w-lg">
    {preview && image && failed !== preview && <a href={link} target="_blank" rel="noopener noreferrer"><img src={preview} alt={file.name} width={file.width ?? 400} height={file.height ?? 260} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(preview)} className="mb-2 h-auto max-h-80 w-auto max-w-full rounded-lg border border-line/60 object-contain object-left" /></a>}
    {preview && file.contentType?.startsWith("video/") && <video src={preview} controls preload="none" className="mb-2 max-h-80 max-w-full rounded-lg" />}
    {preview && file.contentType?.startsWith("audio/") && <audio src={preview} controls preload="none" className="mb-2 max-w-full" />}
    <a href={link} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-full items-center gap-2 rounded-lg border border-line bg-card px-2.5 py-1.5 text-xs text-fg transition-colors hover:bg-surface"><FileText className="h-3.5 w-3.5 shrink-0 text-subtle" /><span className="break-all">{file.name}</span>{file.size !== undefined && <span className="shrink-0 tabular-nums text-subtle">{file.size < 1048576 ? `${Math.ceil(file.size / 1024)} KB` : `${(file.size / 1048576).toFixed(1)} MB`}</span>}</a>
    {failed === preview && <p className="mt-1 text-2xs text-subtle">Preview unavailable. Open the attachment to view it.</p>}
  </div>;
}
export const MessageContent = memo(function MessageContent({ message, channels, guildId }: { message: Message; channels: Context["channels"]; guildId?: string }) {
  const context = { mentions: message.mentions, channels, guildId };
  const rich = !!message.attachments?.length || !!message.embeds?.length;
  return <div className="mt-0.5 min-w-0 text-sm text-fg/90">
    {message.text ? <MessageMarkdown text={message.text} context={context} /> : !rich && <p className="italic text-muted">{message.messageType === 7 ? "Joined the server." : "Message content is unavailable in the indexed snapshot."}</p>}
    {message.attachments?.map((file) => <Attachment key={file.id || file.url} file={file} />)}
    {message.embeds?.map((embed, index) => <div key={`${embed.url ?? "embed"}-${index}`} className="mt-2 max-w-xl rounded-lg border border-l-[3px] border-line bg-surface px-3.5 py-3 text-sm" style={{ borderLeftColor: typeof embed.color === "number" && embed.color >= 0 && embed.color <= 16777215 ? `#${Math.floor(embed.color).toString(16).padStart(6, "0")}` : undefined }}>
      {embed.author && <p className="mb-1 text-xs font-medium">{embed.author}</p>}
      {embed.title && <p className="mb-2 font-semibold">{safeMessageLink(embed.url) ? <a href={embed.url} target="_blank" rel="noopener noreferrer" className="text-brand hover:underline">{embed.title}</a> : embed.title}</p>}
      {embed.description && <MessageMarkdown text={embed.description} context={context} />}
      {!!embed.fields?.length && <dl className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">{embed.fields.map((field, fieldIndex) => <div key={fieldIndex} className={field.inline ? "" : "sm:col-span-2"}><dt className="mb-1 font-semibold">{field.name}</dt><dd><MessageMarkdown text={field.value} context={context} /></dd></div>)}</dl>}
      {trustedMessageImage(embed.imageUrl ?? embed.thumbnailUrl) && <img src={trustedMessageImage(embed.imageUrl ?? embed.thumbnailUrl)} alt={embed.title ?? "Embedded image"} loading="lazy" referrerPolicy="no-referrer" className="mt-2 max-h-64 max-w-full rounded-lg object-contain" />}
      {embed.footer && <p className="mt-2 text-2xs text-subtle">{embed.footer}</p>}
    </div>)}
  </div>;
});
