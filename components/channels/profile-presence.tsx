import { CircleHelp } from "lucide-react";
import type { MemberProfile } from "@/types";

export function ProfilePresence({ presence }: { presence?: MemberProfile["presence"] }) {
  const status = presence?.status ?? "unknown";
  const label = status === "online" ? "Online" : status === "idle" ? "Idle" : status === "dnd" ? "Do Not Disturb" : status === "offline" ? "Offline" : "Status unavailable";
  return <span className="absolute bottom-1.5 right-1.5 flex h-8 w-8 items-center justify-center rounded-full border-[4px] border-card bg-card" title={label} aria-label={label}>
    {status === "online" ? <span className="h-5 w-5 rounded-full bg-[#23a55a]" /> : status === "idle" ? <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden><circle cx="11" cy="11" r="10" fill="#f0b232" /><circle cx="5" cy="5" r="8" style={{ fill: "rgb(var(--card))" }} /></svg> : status === "dnd" ? <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#f23f43]"><span className="h-1 w-3 rounded-sm bg-card" /></span> : status === "offline" ? <span className="h-5 w-5 rounded-full border-4 border-[#80848e]" /> : <CircleHelp className="h-5 w-5 text-subtle" />}
  </span>;
}
