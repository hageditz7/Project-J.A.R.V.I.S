"use client";

import { useState } from "react";
import { Orbit } from "lucide-react";
import { cn } from "@/lib/utils";

export function BrandLogo({ compact = false, className }: { compact?: boolean; className?: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className={cn("relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full", compact ? "h-9 w-9" : "h-14 w-14", className)}>
      {!failed ? (
        <img
          src="/jarvis-logo.jpg?v=20261208"
          alt="J.A.R.V.I.S emblem"
          width={compact ? 40 : 96}
          height={compact ? 40 : 96}
          loading="eager"
          decoding="async"
          onError={() => setFailed(true)}
          referrerPolicy="no-referrer"
          className="h-full w-full rounded-full object-contain drop-shadow-[0_0_18px_rgba(67,166,255,0.5)]"
        />
      ) : (
        <span className="flex h-full w-full items-center justify-center rounded-full border border-sky-300/50 bg-sky-400/10 text-sky-200 shadow-[0_0_22px_rgba(59,164,255,.25)]">
          <Orbit className={compact ? "h-5 w-5" : "h-8 w-8"} />
        </span>
      )}
    </span>
  );
}
