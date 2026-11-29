"use client";

import { create } from "zustand";
import {
  applyThemeToDocument,
  type AppTheme,
} from "@/lib/theme";
import type {
  JarvisVisualState,
  PreferencesDto,
  SessionUserDto,
} from "@/lib/types";

export type AppView =
  | "command"
  | "conversations"
  | "workflows"
  | "integrations"
  | "memory"
  | "settings";

interface JarvisStore {
  // ---- session ----
  user: SessionUserDto | null;
  preferences: PreferencesDto | null;
  sessionChecked: boolean;
  setUser: (user: SessionUserDto | null) => void;
  setPreferences: (preferences: PreferencesDto | null) => void;
  setSessionChecked: (checked: boolean) => void;

  // ---- single-route navigation ----
  view: AppView;
  setView: (view: AppView) => void;

  // ---- theme ----
  theme: AppTheme;
  setTheme: (theme: AppTheme) => void;

  // ---- jarvis runtime ----
  jarvisState: JarvisVisualState;
  setJarvisState: (state: JarvisVisualState) => void;
  activeConversationId: string | null;
  setActiveConversationId: (id: string | null) => void;

  // ---- panel refresh signals ----
  approvalsVersion: number;
  activityVersion: number;
  workflowsVersion: number;
  integrationsVersion: number;
  bumpApprovals: () => void;
  bumpActivity: () => void;
  bumpWorkflows: () => void;
  bumpIntegrations: () => void;
}

export const useJarvisStore = create<JarvisStore>((set) => ({
  user: null,
  preferences: null,
  sessionChecked: false,
  setUser: (user) => set({ user }),
  setPreferences: (preferences) => set({ preferences }),
  setSessionChecked: (sessionChecked) => set({ sessionChecked }),

  view: "command",
  setView: (view) => set({ view }),

  // deterministic "orange" during SSR; the boot effect in page.tsx
  // hydrates the stored preference right after mount (no hydration drift)
  theme: "orange",
  setTheme: (theme) => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem("jarvis-theme", theme);
    }
    applyThemeToDocument(theme);
    set({ theme });
  },

  jarvisState: "idle",
  setJarvisState: (jarvisState) => set({ jarvisState }),
  activeConversationId: null,
  setActiveConversationId: (activeConversationId) => set({ activeConversationId }),

  approvalsVersion: 0,
  activityVersion: 0,
  workflowsVersion: 0,
  integrationsVersion: 0,
  bumpApprovals: () => set((s) => ({ approvalsVersion: s.approvalsVersion + 1 })),
  bumpActivity: () => set((s) => ({ activityVersion: s.activityVersion + 1 })),
  bumpWorkflows: () => set((s) => ({ workflowsVersion: s.workflowsVersion + 1 })),
  bumpIntegrations: () => set((s) => ({ integrationsVersion: s.integrationsVersion + 1 })),
}));
