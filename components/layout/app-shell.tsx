"use client";

import {
  Bell,
  BookOpen,
  Bot,
  ChevronLeft,
  ClipboardCheck,
  Database,
  FileBarChart,
  FolderKanban,
  Gauge,
  MailCheck,
  Map,
  Menu,
  Moon,
  Search,
  Settings,
  SlidersHorizontal,
  Sun,
  Table2,
  Users,
  Wallet,
} from "lucide-react";
import { motion, useReducedMotion } from "framer-motion";
import { useTheme } from "next-themes";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState, type ReactNode } from "react";
import { BASIN_META, BASIN_ORDER, RANGE_META } from "@/lib/constants";
import { buildQuery, parseBasin, parseRange } from "@/lib/query";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/store/ui-store";
import { useWorkspace } from "@/store/workspace-store";
import type { AppNotification, OutreachDraft, PipelineDeal } from "@/types";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { CommandPalette } from "@/components/layout/command-palette";
import { formatRelativeTime } from "@/lib/format";
import { PAGE_GUIDE } from "@/lib/guide";
import { HelpButton } from "@/components/shared/page-help";

const ICON_TINT: Record<string, string> = {
  "/": "text-pending",
  "/guide": "text-accent",
  "/opportunities": "text-royalty",
  "/map": "text-producing",
  "/market": "text-accent",
  "/owners": "text-permitted",
  "/valuation": "text-pending",
  "/review": "text-risk",
  "/pipeline": "text-positive",
  "/outreach": "text-royalty",
  "/agents": "text-producing",
  "/sources": "text-permitted",
  "/reports": "text-accent",
  "/criteria": "text-pending",
  "/settings": "text-muted-foreground",
};

const NAV = [
  { label: "Overview", items: [
    { href: "/", label: "Command Center", icon: Gauge },
    { href: "/guide", label: "Start here: Guide", icon: BookOpen },
  ] },
  { label: "Discover", items: [
    { href: "/opportunities", label: "Opportunity Explorer", icon: Table2 },
    { href: "/map", label: "Interactive Map", icon: Map },
    { href: "/market", label: "Market Intelligence", icon: FileBarChart },
  ] },
  { label: "Evaluate", items: [
    { href: "/owners", label: "Owner Research", icon: Users },
    { href: "/valuation", label: "Valuation Studio", icon: Wallet },
    { href: "/review", label: "Review Queue", icon: ClipboardCheck },
  ] },
  { label: "Execute", items: [
    { href: "/pipeline", label: "Acquisition Pipeline", icon: FolderKanban },
    { href: "/outreach", label: "Outreach Approvals", icon: MailCheck },
  ] },
  { label: "System", items: [
    { href: "/agents", label: "AI Agents", icon: Bot },
    { href: "/sources", label: "Data Sources", icon: Database },
    { href: "/reports", label: "Reports", icon: FileBarChart },
    { href: "/criteria", label: "Investment Criteria", icon: SlidersHorizontal },
    { href: "/settings", label: "Settings", icon: Settings },
  ] },
];

export interface ShellData {
  notifications: AppNotification[];
  pendingOutreach: number;
  deals: PipelineDeal[];
  outreach: OutreachDraft[];
  doNotContact: Record<string, boolean>;
}

export function AppShell({ shell, children }: { shell: ShellData; children: ReactNode }) {
  const hydrate = useWorkspace((state) => state.hydrate);
  const setPaletteOpen = useUiStore((state) => state.setPaletteOpen);
  const mobileOpen = useUiStore((state) => state.mobileNavOpen);
  const setMobileNavOpen = useUiStore((state) => state.setMobileNavOpen);
  const pathname = usePathname();
  const fullBleed = pathname === "/map";

  useEffect(() => {
    hydrate({ deals: shell.deals, outreach: shell.outreach, doNotContact: shell.doNotContact });
  }, [hydrate, shell.deals, shell.outreach, shell.doNotContact]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setPaletteOpen]);

  if (pathname.startsWith("/login")) return <>{children}</>;

  return (
    <div className="flex min-h-screen">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2">Skip to content</a>
      {mobileOpen ? <button className="fixed inset-0 z-30 bg-black/50 lg:hidden" aria-label="Close navigation" onClick={() => setMobileNavOpen(false)} /> : null}
      <Sidebar pending={shell.pendingOutreach} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Suspense fallback={<div className="h-14 border-b bg-background" />}>
          <TopBar notifications={shell.notifications} />
        </Suspense>
        <main id="main" className={cn("min-w-0 flex-1", fullBleed ? "overflow-hidden" : "overflow-auto")}>
          <PageFade fullBleed={fullBleed}>{children}</PageFade>
        </main>
      </div>
      <CommandPalette />
    </div>
  );
}

function Sidebar({ pending }: { pending: number }) {
  const pathname = usePathname();
  const collapsed = useUiStore((state) => state.sidebarCollapsed);
  const toggle = useUiStore((state) => state.toggleSidebar);
  const mobileOpen = useUiStore((state) => state.mobileNavOpen);
  const setMobileNavOpen = useUiStore((state) => state.setMobileNavOpen);
  return (
    <aside className={cn("fixed inset-y-0 left-0 z-40 flex flex-col overflow-hidden border-r text-sidebar-foreground transition-[width,transform] duration-200 lg:sticky lg:translate-x-0", collapsed ? "w-[76px]" : "w-[248px]", mobileOpen ? "translate-x-0" : "-translate-x-full")}>
      <img src="/art/sidebar-veil.jpg" alt="" className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-70" />
      <div className="pointer-events-none absolute inset-0 bg-sidebar/78" />
      <div className={cn("relative flex h-14 items-center gap-2 border-b px-3", collapsed && "justify-center")}>
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand text-sm font-bold text-brand-ink shadow-sm" aria-hidden>E</span>
        {collapsed ? null : <div><p className="text-sm font-semibold leading-none tracking-tight">EDGE</p><p className="text-[11px] text-muted-foreground">Energy</p></div>}
      </div>
      <nav className="relative flex-1 space-y-5 overflow-y-auto px-2 py-4" aria-label="Primary">
        {NAV.map((group) => (
          <div key={group.label}>
            {collapsed ? null : <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">{group.label}</p>}
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const active = item.href === "/" ? pathname === "/" : pathname === item.href || pathname.startsWith(`${item.href}/`);
                const Icon = item.icon;
                return (
                  <li key={item.href}>
                    <Link href={item.href} aria-current={active ? "page" : undefined} title={collapsed ? `${item.label}: ${PAGE_GUIDE[item.href]?.summary ?? ""}` : PAGE_GUIDE[item.href]?.summary} onClick={() => setMobileNavOpen(false)} className={cn("flex items-center gap-2 rounded-xl px-2 py-1.5 text-sm transition-colors", collapsed && "justify-center", active ? "bg-primary/15 text-foreground shadow-sm ring-1 ring-primary/30" : "text-muted-foreground hover:bg-primary/10 hover:text-foreground")}>
                      <span className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10", ICON_TINT[item.href])}>
                        <Icon className="h-4 w-4" />
                      </span>
                      {collapsed ? null : <span className="truncate">{item.label}</span>}
                      {!collapsed && item.href === "/outreach" && pending > 0 ? <span className="num ml-auto rounded-full bg-brand px-1.5 text-[10px] font-semibold text-brand-ink">{pending}</span> : null}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      <button type="button" onClick={toggle} className="relative hidden h-12 items-center gap-2 border-t px-3 text-sm text-muted-foreground hover:text-foreground lg:flex" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
        <ChevronLeft className={cn("h-4 w-4 transition-transform", collapsed && "rotate-180")} />
        {collapsed ? null : "Collapse"}
      </button>
    </aside>
  );
}

function TopBar({ notifications }: { notifications: AppNotification[] }) {
  const pathname = usePathname();
  const router = useRouter();
  const params = useSearchParams();
  const basin = parseBasin(params.get("basin") ?? undefined);
  const range = parseRange(params.get("range") ?? undefined);
  const setPaletteOpen = useUiStore((state) => state.setPaletteOpen);
  const setMobileNavOpen = useUiStore((state) => state.setMobileNavOpen);
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  function push(patch: Record<string, string | null>) {
    router.push(buildQuery(pathname, new URLSearchParams(params.toString()), patch));
  }

  return (
    <header className="sticky top-0 z-20 border-b bg-background/75 backdrop-blur-xl">
      <div className="flex h-14 items-center gap-2 px-3 sm:gap-3 lg:px-5">
      <button type="button" className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border bg-card/80 lg:hidden" onClick={() => setMobileNavOpen(true)} aria-label="Open navigation"><Menu className="h-4 w-4" /></button>
      <button type="button" onClick={() => setPaletteOpen(true)} className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md border bg-card/70 px-3 text-sm text-muted-foreground md:max-w-md">
        <Search className="h-4 w-4 shrink-0" />
        <span className="truncate">Search owners, API numbers, leases…</span>
        <kbd className="ml-auto hidden rounded border px-1.5 text-[10px] sm:inline">Ctrl K</kbd>
      </button>
      <div className="hidden items-center gap-1 xl:flex" role="group" aria-label="Basin">
        <BasinButton active={basin === "all"} onClick={() => push({ basin: null })}>All</BasinButton>
        {BASIN_ORDER.map((id) => (
          <BasinButton key={id} active={basin === id} onClick={() => push({ basin: id })}>{BASIN_META[id].label}</BasinButton>
        ))}
      </div>
      <label className="hidden items-center gap-2 text-xs text-muted-foreground xl:flex">
        <span className="sr-only">Date range</span>
        <select className="h-9 rounded-md border bg-card px-2 text-sm text-foreground" value={range} onChange={(event) => push({ range: event.target.value })} aria-label="Date range">
          {Object.entries(RANGE_META).map(([key, meta]) => <option key={key} value={key}>{meta.label}</option>)}
        </select>
      </label>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon" aria-label="Notifications">
            <Bell className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-80">
          <DropdownMenuLabel>High-value alerts</DropdownMenuLabel>
          {notifications.map((note) => (
            <DropdownMenuItem key={note.id} onSelect={() => router.push(note.href)} className="items-start">
              <span>
                <span className="block font-medium">{note.title}</span>
                <span className="block text-xs text-muted-foreground">{note.body}</span>
                <span className="block text-[11px] text-muted-foreground">{formatRelativeTime(note.at)}</span>
              </span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <HelpButton />
      <Button variant="outline" size="icon" aria-label="Toggle color theme" onClick={() => setTheme(resolvedTheme === "light" ? "dark" : "light")}>
        {mounted && resolvedTheme === "light" ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className="flex h-9 items-center gap-2 rounded-md border bg-card px-2" aria-label="Account menu">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-brand text-[10px] font-bold text-brand-ink">N</span>
            <span className="hidden text-left text-xs leading-tight lg:block"><span className="block font-medium">Nathan</span><span className="text-muted-foreground">Acquisitions</span></span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuLabel>nathan@edge-energy.example</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => router.push("/settings")}>Settings</DropdownMenuItem>
          <DropdownMenuItem disabled>Local preview · no sign-in yet</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      </div>
      <div className="flex items-center gap-2 overflow-x-auto px-3 pb-2 xl:hidden">
        <label>
          <span className="sr-only">Basin</span>
          <select className="h-9 rounded-md border bg-card px-2 text-sm text-foreground" value={basin} onChange={(event) => push({ basin: event.target.value === "all" ? null : event.target.value })} aria-label="Basin">
            <option value="all">All basins</option>
            {BASIN_ORDER.map((id) => <option key={id} value={id}>{BASIN_META[id].label}</option>)}
          </select>
        </label>
        <label>
          <span className="sr-only">Date range</span>
          <select className="h-9 rounded-md border bg-card px-2 text-sm text-foreground" value={range} onChange={(event) => push({ range: event.target.value })} aria-label="Date range">
            {Object.entries(RANGE_META).map(([key, meta]) => <option key={key} value={key}>{meta.label}</option>)}
          </select>
        </label>
      </div>
    </header>
  );
}

function BasinButton({ active, children, onClick }: { active: boolean; children: ReactNode; onClick: () => void }) {
  return <button type="button" onClick={onClick} className={cn("rounded-full px-2.5 py-1 text-xs font-medium transition-colors", active ? "bg-brand text-brand-ink" : "text-muted-foreground hover:bg-muted")}>{children}</button>;
}

function PageFade({ children, fullBleed }: { children: ReactNode; fullBleed: boolean }) {
  const pathname = usePathname();
  const reduce = useReducedMotion();
  if (reduce || fullBleed) return <>{children}</>;
  return (
    <motion.div key={pathname} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] as const }}>
      {children}
    </motion.div>
  );
}
