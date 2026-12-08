// JARVIS — dual theme system (Iron Man orange / Arc Reactor blue).
// CSS-side theming lives in globals.css via [data-theme] attributes.
// This module carries the WebGL-side palette used by the 3D core.

export type AppTheme = "orange" | "blue" | "red";

export const THEMES: AppTheme[] = ["orange", "blue", "red"];

export function isAppTheme(v: unknown): v is AppTheme {
  return v === "orange" || v === "blue" || v === "red";
}

/** Palette for the 3D core (hex strings — cheap to construct THREE.Color from). */
export interface CorePalette {
  deep: string; // dark saturated body
  mid: string; // primary hologram tone
  bright: string; // highlights / bright arcs
  halo: string; // outer glow
}

export const CORE_PALETTES: Record<AppTheme, CorePalette> = {
  orange: {
    deep: "#ff7a1a",
    mid: "#ff9e2c",
    bright: "#ffd28a",
    halo: "#ffab45",
  },
  blue: {
    deep: "#1560ff",
    mid: "#3fa4ff",
    bright: "#bfe0ff",
    halo: "#5fb0ff",
  },
  red: {
    deep: "#8b001b",
    mid: "#ff244f",
    bright: "#ff9aad",
    halo: "#ff1744",
  },
};

export const THEME_STORAGE_KEY = "jarvis-theme";

/** Applies the theme attribute to <html>. Safe on the client only. */
export function applyThemeToDocument(theme: AppTheme) {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.theme = theme;
}

export function loadStoredTheme(): AppTheme {
  if (typeof window === "undefined") return "orange";
  const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
  return isAppTheme(raw) ? raw : "orange";
}
