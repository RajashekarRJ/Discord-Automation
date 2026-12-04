"use client";
import { ExternalLink, Globe, Music2 } from "lucide-react";
import type { MemberProfile } from "@/types";

function ConnectionIcon({ type }: { type: string }) {
  const icon = "h-5 w-5";
  if (type === "github") return <span className="flex h-6 w-6 items-center justify-center rounded-md border border-line bg-white"><img src="/connection-icons/github.svg" alt="" className={icon} /></span>;
  if (type === "roblox") return <span className="flex h-6 w-6 items-center justify-center"><span className="flex h-5 w-5 rotate-12 items-center justify-center rounded-sm bg-fg"><span className="h-2 w-2 bg-card" /></span></span>;
  if (type === "twitch") return <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[#9146ff]"><img src="/connection-icons/twitch.svg" alt="" className={`${icon} invert`} /></span>;
  if (type === "youtube") return <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[#ff3333]"><img src="/connection-icons/youtube.svg" alt="" className={`${icon} invert`} /></span>;
  if (type === "spotify") return <Music2 className="h-6 w-6 text-[#1ed760]" />;
  return <Globe className="h-6 w-6 text-muted" />;
}
export function ProfileConnections({ profile }: { profile: MemberProfile }) {
  if (!profile.connections.length) return null;
  return <section className="mt-6" aria-label="Connections"><h3 className="eyebrow mb-2">Connections</h3><ul className="space-y-1">
    {profile.connections.map(connection => <li key={`${connection.type}:${connection.id}`}>
      {connection.url ? <a href={connection.url} target="_blank" rel="noopener noreferrer" className="-mx-2 flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-[13px] text-fg transition-colors hover:bg-hover/70" aria-label={`${connection.type}: ${connection.name}`}>
        <span aria-hidden><ConnectionIcon type={connection.type} /></span><span className="min-w-0 flex-1 break-words">{connection.name}</span><ExternalLink className="h-3 w-3 shrink-0 text-subtle" />
      </a> : <span className="flex items-center gap-2.5 py-1.5 text-[13px] text-fg"><ConnectionIcon type={connection.type} /><span className="min-w-0 break-words">{connection.name}</span></span>}
    </li>)}
  </ul></section>;
}
