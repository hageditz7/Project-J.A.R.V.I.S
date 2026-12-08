"use client";

import dynamic from "next/dynamic";
import type { JarvisCoreCanvasProps } from "./JarvisCoreCanvas";

/**
 * Client-only JARVIS 3D core. Import this from anywhere:
 *   import { JarvisCore } from "@/components/jarvis";
 */
export const JarvisCore = dynamic<JarvisCoreCanvasProps>(
  () => import("./JarvisCoreCanvas").then((m) => m.default),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full w-full items-center justify-center">
        <div className="h-28 w-28 animate-pulse-glow rounded-full border border-holo/30 bg-holo/5" />
      </div>
    ),
  }
);
