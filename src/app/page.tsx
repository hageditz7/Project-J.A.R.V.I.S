"use client";

import { useEffect } from "react";
import { useJarvisStore } from "@/store/jarvis-store";
import { api } from "@/lib/api-client";
import GateView from "@/components/views/GateView";
import AppShell from "@/components/AppShell";
import { loadStoredTheme } from "@/lib/theme";
import type { PreferencesDto, SessionUserDto } from "@/lib/types";

function BootScreen() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-void">
      <div className="relative flex h-28 w-28 items-center justify-center">
        <span className="absolute inset-0 rounded-full border border-holo/30 animate-pulse-glow" />
        <span className="absolute inset-3 rounded-full border border-holo/20" />
        <span className="absolute inset-0 rounded-full border-t-2 border-holo/70 anim-spin-14" />
        <span className="h-3 w-3 rounded-full bg-holo shadow-[0_0_24px_var(--holo)]" />
      </div>
      <p className="font-tech text-xs uppercase tracking-[0.4em] text-holo/70">
        Initializing JARVIS
      </p>
    </div>
  );
}

export default function Home() {
  const user = useJarvisStore((s) => s.user);
  const sessionChecked = useJarvisStore((s) => s.sessionChecked);
  const setUser = useJarvisStore((s) => s.setUser);
  const setPreferences = useJarvisStore((s) => s.setPreferences);
  const setSessionChecked = useJarvisStore((s) => s.setSessionChecked);
  const setTheme = useJarvisStore((s) => s.setTheme);

  // hydrate stored theme right after mount (SSR always boots orange)
  useEffect(() => {
    setTheme(loadStoredTheme());
  }, [setTheme]);

  // session check: valid cookie → straight into the app, otherwise the gate
  useEffect(() => {
    let cancelled = false;
    api
      .get<{ user: SessionUserDto; preferences: PreferencesDto }>("/api/auth/me")
      .then((data) => {
        if (cancelled) return;
        setUser(data.user);
        setPreferences(data.preferences);
      })
      .catch(() => {
        if (cancelled) return;
        setUser(null);
        setPreferences(null);
      })
      .finally(() => {
        if (!cancelled) setSessionChecked(true);
      });
    return () => {
      cancelled = true;
    };
  }, [setPreferences, setSessionChecked, setUser]);

  if (!sessionChecked) {
    return <BootScreen />;
  }

  // the app: signed-in users and guests land straight on the core
  if (user) {
    return <AppShell />;
  }

  return <GateView />;
}
