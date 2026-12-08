"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Floating holographic HUD panel with cut corners and corner accents.
 * The central building block of the JARVIS interface.
 */
export function HudPanel({
  title,
  icon,
  actions,
  children,
  className,
  bodyClassName,
  strong = false,
}: {
  title?: string;
  icon?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  strong?: boolean;
}) {
  return (
    <section
      className={cn(
        "hud-panel clip-corner relative",
        strong && "hud-panel-strong",
        className
      )}
    >
      {/* corner accents */}
      <span className="pointer-events-none absolute left-0 top-0 h-2.5 w-2.5 border-l-2 border-t-2 border-holo/70" />
      <span className="pointer-events-none absolute right-0 top-0 h-2.5 w-2.5 border-r-2 border-t-2 border-holo/70" />
      <span className="pointer-events-none absolute bottom-0 left-0 h-2.5 w-2.5 border-b-2 border-l-2 border-holo/70" />
      <span className="pointer-events-none absolute bottom-0 right-0 h-2.5 w-2.5 border-b-2 border-r-2 border-holo/70" />

      {title && (
        <header className="flex items-center justify-between gap-2 border-b border-holo/15 px-4 py-2.5">
          <div className="flex items-center gap-2 text-holo/80">
            {icon}
            <h2 className="hud-title">{title}</h2>
          </div>
          {actions}
        </header>
      )}
      <div className={cn("p-4", bodyClassName)}>{children}</div>
    </section>
  );
}

/** Small labelled readout line in technical mono type. */
export function Readout({
  label,
  value,
  className,
}: {
  label: string;
  value: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex items-baseline justify-between gap-3 font-tech text-xs", className)}>
      <span className="uppercase tracking-[0.18em] text-holo/50">{label}</span>
      <span className="text-holo/90">{value}</span>
    </div>
  );
}
