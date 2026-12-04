"use client";
import { useEffect, useState } from "react";
import * as D from "@radix-ui/react-dialog";
import { cn } from "@/lib/utils";
import { AppSidebar } from "./app-sidebar";
import { AppHeader } from "./app-header";

const COLLAPSE_KEY = "orbitsentry:sidebar-collapsed";

export function AppShell({ children }: { children: React.ReactNode }) {
  const [drawer, setDrawer] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  // Collapsing the sidebar is a per-viewer convenience kept in browser storage.
  useEffect(() => { try { setCollapsed(localStorage.getItem(COLLAPSE_KEY) === "true"); } catch { /* storage unavailable */ } }, []);
  function toggle() {
    setCollapsed((value) => { try { localStorage.setItem(COLLAPSE_KEY, String(!value)); } catch { /* storage unavailable */ } return !value; });
  }
  return (
    <div className="flex h-[100dvh] overflow-hidden bg-bg">
      <aside className={cn("hidden shrink-0 border-r border-line/80 transition-[width] duration-200 lg:block", collapsed ? "w-[64px]" : "w-[252px]")}>
        <AppSidebar collapsed={collapsed} onToggle={toggle} />
      </aside>
      <D.Root open={drawer} onOpenChange={setDrawer}>
        <D.Portal>
          <D.Overlay className="fixed inset-0 z-50 bg-[var(--scrim)] data-[state=open]:animate-fade-in lg:hidden" />
          <D.Content className="fixed inset-y-0 left-0 z-50 w-[272px] max-w-[85vw] border-r border-line shadow-pop outline-none data-[state=open]:animate-nav-in lg:hidden">
            <D.Title className="sr-only">Navigation</D.Title>
            <D.Description className="sr-only">Main navigation</D.Description>
            <AppSidebar onNavigate={() => setDrawer(false)} />
          </D.Content>
        </D.Portal>
      </D.Root>
      <div className="flex min-w-0 flex-1 flex-col">
        <AppHeader onMenu={() => setDrawer(true)} />
        <main id="main" className="flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[1480px] px-4 pb-16 pt-6 sm:px-6 lg:px-10 lg:pt-8">{children}</div>
        </main>
      </div>
    </div>
  );
}
