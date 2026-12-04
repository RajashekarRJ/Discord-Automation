"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BarChart3, Bot, BriefcaseBusiness, ChevronsUpDown, Hash, House, LogOut, PanelLeftClose, PanelLeftOpen, RefreshCw, Server, Settings, ShieldAlert, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { api } from "@/lib/api";
import { Logo } from "./logo";
import { DropdownMenu } from "@/components/ui/dropdown";
import { useApp } from "./providers";

export const NAV = [
  { href: "/", label: "Overview", icon: House, group: "Workspace" },
  { href: "/accounts", label: "Accounts", icon: Users, group: "Workspace" },
  { href: "/auto-scan", label: "Auto Scan", icon: RefreshCw, group: "Workspace" },
  { href: "/servers", label: "Servers", icon: Server, group: "Communities" },
  { href: "/channels", label: "Channels", icon: Hash, group: "Communities" },
  { href: "/scam-watch", label: "Scam Watch", icon: ShieldAlert, group: "Intelligence" },
  { href: "/ai-assistant", label: "AI Assistant", icon: Bot, group: "Intelligence" },
  { href: "/opportunities", label: "Opportunities", icon: BriefcaseBusiness, group: "Intelligence" },
  { href: "/analytics", label: "Analytics", icon: BarChart3, group: "Intelligence" },
  { href: "/settings", label: "Settings", icon: Settings, group: "System" },
];
const GROUPS = [...new Set(NAV.map((item) => item.group))];

export function AppSidebar({ onNavigate, collapsed = false, onToggle }: { onNavigate?: () => void; collapsed?: boolean; onToggle?: () => void }) {
  const path = usePathname();
  const { settings, toast } = useApp();
  return (
    <div className="flex h-full flex-col bg-sidebar">
      <div className={cn("flex h-14 shrink-0 items-center", collapsed ? "justify-center px-2" : "justify-between gap-2 pl-4 pr-2")}>
        {collapsed ? (
          onToggle && <button onClick={onToggle} aria-label="Expand sidebar" title="Expand sidebar" className="group relative flex h-9 w-9 items-center justify-center rounded-lg hover:bg-hover">
            <span className="transition-opacity group-hover:opacity-0"><Logo size={26} wordmark={false} /></span>
            <PanelLeftOpen className="absolute h-[18px] w-[18px] text-muted opacity-0 transition-opacity group-hover:opacity-100" />
          </button>
        ) : <>
          <Link href="/" onClick={onNavigate} className="min-w-0 rounded-lg"><Logo size={30} subtitle={false} /></Link>
          {onToggle && <button onClick={onToggle} aria-label="Collapse sidebar" title="Collapse sidebar" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-subtle transition-colors hover:bg-hover hover:text-fg"><PanelLeftClose className="h-[18px] w-[18px]" /></button>}
        </>}
      </div>
      {!collapsed && <p className="-mt-2 mb-3 truncate px-4 text-2xs text-subtle">Multi-Account Community Assistant</p>}
      <nav aria-label="Main" className={cn("flex-1 overflow-y-auto pb-4", collapsed ? "px-2" : "px-2.5")}>
        {GROUPS.map((group) => (
          <div key={group} className="mt-3 first:mt-1">
            {collapsed ? <div className="mx-2 mb-2 h-px bg-line first:hidden" aria-hidden /> : <div className="mb-1 px-2.5 text-2xs font-medium text-subtle">{group}</div>}
            <ul className="space-y-px">
              {NAV.filter((item) => item.group === group).map(({ href, label, icon: Icon }) => {
                const active = href === "/" ? path === "/" : path.startsWith(href);
                return (
                  <li key={href}>
                    <Link
                      href={href}
                      onClick={onNavigate}
                      aria-current={active ? "page" : undefined}
                      aria-label={collapsed ? label : undefined}
                      title={collapsed ? label : undefined}
                      className={cn(
                        "relative flex h-9 items-center gap-2.5 rounded-lg text-sm transition-colors",
                        collapsed ? "justify-center" : "px-2.5",
                        active ? "bg-hover font-medium text-fg" : "text-muted hover:bg-hover/60 hover:text-fg",
                      )}
                    >
                      <Icon className={cn("h-[18px] w-[18px] shrink-0", active ? "text-fg" : "text-subtle")} strokeWidth={1.75} />
                      {!collapsed && <span className="truncate">{label}</span>}
                      {active && !collapsed && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-brand" aria-hidden />}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      <div className={cn("shrink-0 border-t border-line/70", collapsed ? "p-2" : "p-2.5")}>
        <DropdownMenu
          align="start"
          side="top"
          label="Signed in as administrator"
          trigger={
            <button aria-label="Workspace menu" className={cn("flex w-full items-center gap-2.5 rounded-lg text-left transition-colors hover:bg-hover", collapsed ? "justify-center p-1.5" : "p-2")}>
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand/15 text-[13px] font-semibold text-brand">{settings.workspaceName[0]}</span>
              {!collapsed && <>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium">{settings.workspaceName}</span>
                  <span className="block text-2xs text-subtle">Administrator</span>
                </span>
                <ChevronsUpDown className="h-4 w-4 text-subtle" />
              </>}
            </button>
          }
          items={[
            { label: "Settings", onSelect: () => (window.location.href = "/settings"), icon: <Settings /> },
            { label: "Log out", onSelect: () => void api.logout().catch(error => toast(error instanceof Error ? error.message : "Sign-out failed", "danger")), danger: true, icon: <LogOut />, separatorBefore: true },
          ]}
        />
      </div>
    </div>
  );
}
