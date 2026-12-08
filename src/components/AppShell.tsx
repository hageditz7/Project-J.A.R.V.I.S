"use client";

import { useEffect } from "react";
import Image from "next/image";
import {
  Blocks,
  ChevronDown,
  History,
  LogOut,
  Orbit,
  Settings,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { useJarvisStore, type AppView } from "@/store/jarvis-store";
import { api } from "@/lib/api-client";
import { THEMES } from "@/lib/theme";
import { isGuestUser } from "@/lib/types";
import { cn } from "@/lib/utils";
import CommandCenter from "@/components/views/CommandCenter";
import ConversationsView from "@/components/views/ConversationsView";
import WorkflowsView from "@/components/views/WorkflowsView";
import PluginsView from "@/components/views/PluginsView";
import MemoryView from "@/components/views/MemoryView";
import SettingsView from "@/components/views/SettingsView";

const NAV: { view: AppView; label: string; icon: LucideIcon }[] = [
  { view: "command", label: "Home", icon: Orbit },
  { view: "integrations", label: "Plugins", icon: Blocks },
  { view: "conversations", label: "History", icon: History },
  { view: "workflows", label: "Workflows", icon: Workflow },
  { view: "settings", label: "Settings", icon: Settings },
];

const VIEW_TITLE: Record<AppView, string> = {
  command: "JARVIS",
  integrations: "PLUGINS",
  conversations: "HISTORY",
  workflows: "WORKFLOWS",
  memory: "MEMORY",
  settings: "SETTINGS",
};

function CoreMark({ compact = false }: { compact?: boolean }) {
  return (
    <Image
      src="/jarvis-logo.jpg"
      alt="J.A.R.V.I.S emblem"
      width={compact ? 40 : 48}
      height={compact ? 40 : 48}
      priority
      unoptimized
      className={cn(
        "shrink-0 rounded-full object-contain drop-shadow-[0_0_14px_rgba(255,160,45,0.42)]",
        compact ? "h-8 w-8 sm:h-9 sm:w-9" : "h-9 w-9"
      )}
    />
  );
}

export default function AppShell() {
  const user = useJarvisStore((s) => s.user);
  const preferences = useJarvisStore((s) => s.preferences);
  const setPreferences = useJarvisStore((s) => s.setPreferences);
  const view = useJarvisStore((s) => s.view);
  const setView = useJarvisStore((s) => s.setView);
  const setUser = useJarvisStore((s) => s.setUser);
  const setActiveConversationId = useJarvisStore((s) => s.setActiveConversationId);
  const theme = useJarvisStore((s) => s.theme);
  const setTheme = useJarvisStore((s) => s.setTheme);

  const isGuest = isGuestUser(user);

  // hydrate preferences if the user arrived without them (e.g. fresh auth)
  useEffect(() => {
    if (!user || preferences) return;
    let cancelled = false;
    api
      .get<{ preferences: NonNullable<typeof preferences> }>("/api/auth/me")
      .then((data) => {
        if (!cancelled) setPreferences(data.preferences);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [user, preferences, setPreferences]);

  const logout = async () => {
    try {
      await api.post("/api/auth/logout");
    } catch {
      // proceed regardless
    }
    setUser(null);
    setPreferences(null);
    setActiveConversationId(null);
    setView("command");
    toast.info("JARVIS standing by.");
  };

  const initials = (user?.name ?? "?")
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-void">
      {/* ambient background */}
      <div className="pointer-events-none fixed inset-0 bg-grid" />

      {/* ---------- desktop rail ---------- */}
      <nav
        aria-label="Primary"
        className="z-20 hidden w-16 shrink-0 flex-col items-center gap-1 border-r border-holo/15 bg-black/40 py-4 backdrop-blur md:flex"
      >
        <div className="mb-4 flex h-10 w-10 items-center justify-center">
          <CoreMark />
        </div>
        {NAV.map((item) => {
          const active = view === item.view || (view === "memory" && item.view === "settings");
          return (
            <button
              key={item.view}
              onClick={() => setView(item.view)}
              aria-label={item.label}
              aria-current={active ? "page" : undefined}
              title={item.label}
              className={cn(
                "group relative flex h-11 w-11 items-center justify-center rounded-md transition",
                active
                  ? "text-holo-bright"
                  : "text-holo/45 hover:text-holo hover:bg-holo/10"
              )}
            >
              {active && (
                <span className="absolute left-0 top-1/2 h-6 w-0.5 -translate-y-1/2 rounded-full bg-holo shadow-[0_0_8px_var(--holo)]" />
              )}
              <item.icon className="h-5 w-5" strokeWidth={1.6} />
            </button>
          );
        })}
      </nav>

      {/* ---------- main column ---------- */}
      <div className="relative z-10 flex min-w-0 flex-1 flex-col">
        {/* top bar */}
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-holo/15 bg-black/55 px-3 backdrop-blur-xl sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex shrink-0 items-center gap-2.5">
              <CoreMark compact />
              <span className="font-display text-[13px] font-semibold tracking-[0.24em] text-holo-bright drop-shadow-[0_0_10px_rgba(255,176,84,0.28)] sm:text-sm">
                J.A.R.V.I.S
              </span>
            </div>
            <span className="h-5 w-px bg-holo/20" />
            <span className="truncate font-tech text-[9px] uppercase tracking-[0.22em] text-holo/50 sm:text-[10px]">
              {VIEW_TITLE[view]}
            </span>
            {isGuest && (
              <span className="clip-corner-sm border border-holo/25 px-1.5 py-0.5 font-tech text-[8px] uppercase tracking-[0.2em] text-holo/60">
                Guest
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            {/* theme toggle */}
            <div className="flex items-center gap-1.5 glass rounded-full px-2 py-1.5">
              {THEMES.map((t) => (
                <button
                  key={t}
                  onClick={() => setTheme(t)}
                  aria-label={`${t} theme`}
                  aria-pressed={theme === t}
                  className={cn(
                    "h-3.5 w-3.5 rounded-full border transition",
                    t === "orange"
                      ? "border-ember/60 bg-[radial-gradient(circle,#ffb454,#ff6b1a)]"
                      : "border-holo-deep/60 bg-[radial-gradient(circle,#a8d4ff,#1560ff)]",
                    theme === t
                      ? "scale-110 shadow-[0_0_8px_var(--holo)] ring-1 ring-holo/70"
                      : "opacity-40 hover:opacity-90"
                  )}
                />
              ))}
            </div>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  className="flex items-center gap-2 rounded-md px-2 py-1.5 transition hover:bg-holo/10"
                  aria-label="Account menu"
                >
                  <Avatar className="h-7 w-7 border border-holo/30">
                    <AvatarFallback className="bg-holo/15 font-tech text-[11px] text-holo">
                      {initials}
                    </AvatarFallback>
                  </Avatar>
                  <ChevronDown className="h-3.5 w-3.5 text-holo/50" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56 border-holo/25 bg-popover/95">
                <DropdownMenuLabel className="font-tech text-xs tracking-wider text-holo/60">
                  {user?.email}
                </DropdownMenuLabel>
                <DropdownMenuSeparator className="bg-holo/15" />
                <DropdownMenuItem onClick={() => setView("settings")} className="gap-2">
                  <Settings className="h-4 w-4" /> Settings
                </DropdownMenuItem>
                <DropdownMenuItem onClick={logout} className="gap-2 text-red-300 focus:text-red-200">
                  <LogOut className="h-4 w-4" /> Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        {/* view area */}
        <main className="min-h-0 flex-1">
          {view === "command" && <CommandCenter />}
          {view === "integrations" && <PluginsView />}
          {view === "conversations" && <ConversationsView />}
          {view === "workflows" && <WorkflowsView />}
          {view === "memory" && <MemoryView />}
          {view === "settings" && <SettingsView />}
        </main>

        {/* ---------- mobile bottom nav ---------- */}
        <nav
          aria-label="Primary mobile"
          className="z-20 flex shrink-0 items-stretch justify-around border-t border-holo/15 bg-black/60 backdrop-blur md:hidden"
        >
          {NAV.map((item) => {
            const active = view === item.view || (view === "memory" && item.view === "settings");
            return (
              <button
                key={item.view}
                onClick={() => setView(item.view)}
                aria-label={item.label}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-[52px] flex-1 flex-col items-center justify-center gap-0.5 py-1.5 transition",
                  active ? "text-holo-bright" : "text-holo/40"
                )}
              >
                <item.icon className="h-5 w-5" strokeWidth={1.6} />
                <span className="font-tech text-[8px] uppercase tracking-[0.15em]">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
