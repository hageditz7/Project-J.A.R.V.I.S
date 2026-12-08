"use client";

import { useEffect, useRef } from "react";
import { audioBus, WAVE_BINS } from "@/lib/audio-bus";
import { JARVIS_STATE_META, type JarvisVisualState } from "@/lib/types";
import { cn } from "@/lib/utils";

const STATE_DOT: Record<JarvisVisualState, string> = {
  idle: "bg-holo/70",
  listening: "bg-holo animate-pulse",
  thinking: "bg-gold animate-pulse",
  executing: "bg-holo-bright animate-pulse",
  speaking: "bg-gold animate-pulse",
  success: "bg-gold",
  error: "bg-red-500 animate-pulse",
};

/** Live state indicator chip. */
export function StateChip({ state, className }: { state: JarvisVisualState; className?: string }) {
  return (
    <div
      className={cn(
        "hud-panel clip-corner-sm flex items-center gap-2 px-3 py-1.5",
        className
      )}
      role="status"
      aria-label={`JARVIS state: ${JARVIS_STATE_META[state].label}`}
    >
      <span className={cn("h-2 w-2 rounded-full", STATE_DOT[state])} />
      <span className="font-tech text-[11px] uppercase tracking-[0.25em] text-holo/90">
        {JARVIS_STATE_META[state].label}
      </span>
      <span className="hidden text-holo/40 md:inline">·</span>
      <span className="hidden text-[11px] text-holo/50 md:inline">
        {JARVIS_STATE_META[state].hint}
      </span>
    </div>
  );
}

/** Audio-reactive bar meter fed by the shared audio bus (no re-renders). */
export function WaveformBars({
  bars = 28,
  className,
}: {
  bars?: number;
  className?: string;
}) {
  const refs = useRef<(HTMLSpanElement | null)[]>([]);

  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const live = audioBus.source !== "none";
      for (let i = 0; i < bars; i++) {
        const el = refs.current[i];
        if (!el) continue;
        const v = live ? audioBus.wave[i % WAVE_BINS] : 0;
        el.style.height = `${3 + v * 24}px`;
        el.style.opacity = live ? String(0.35 + v * 0.65) : "0.22";
      }
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, [bars]);

  return (
    <div className={cn("flex h-7 items-center gap-[3px]", className)} aria-hidden="true">
      {Array.from({ length: bars }).map((_, i) => (
        <span
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          className="w-[3px] rounded-full bg-holo"
          style={{ height: 3 }}
        />
      ))}
    </div>
  );
}

/** Status dot for integrations / systems. */
export function StatusDot({ status }: { status: string }) {
  const map: Record<string, string> = {
    connected: "bg-emerald-400",
    awaiting_configuration: "bg-amber-400 animate-pulse",
    disconnected: "bg-holo/25",
  };
  return <span className={cn("h-2 w-2 rounded-full", map[status] ?? "bg-holo/25")} />;
}
