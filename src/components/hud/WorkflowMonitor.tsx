"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  CircleDashed,
  Loader2,
  Minus,
  PlugZap,
  Square,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { HudPanel } from "@/components/hud/HudPanel";
import { api } from "@/lib/api-client";
import { useJarvisStore } from "@/store/jarvis-store";
import type { WorkflowDto, WorkflowStepDto } from "@/lib/types";
import { cn } from "@/lib/utils";

const ACTIVE_STATUSES = new Set(["planned", "running", "awaiting_approval"]);

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  planned: { label: "PLANNED", cls: "text-holo/70 border-holo/30" },
  awaiting_approval: { label: "AWAITING APPROVAL", cls: "text-amber-300 border-amber-400/40 animate-pulse" },
  running: { label: "EXECUTING", cls: "text-holo-bright border-holo/50" },
  completed: { label: "COMPLETED", cls: "text-emerald-300 border-emerald-400/40" },
  failed: { label: "FAILED", cls: "text-red-400 border-red-400/40" },
  blocked: { label: "BLOCKED", cls: "text-amber-300 border-amber-400/40" },
  cancelled: { label: "CANCELLED", cls: "text-holo/50 border-holo/25" },
};

function StepIcon({ status }: { status: WorkflowStepDto["status"] }) {
  switch (status) {
    case "completed":
      return <Check className="h-3.5 w-3.5 text-emerald-300" />;
    case "running":
      return <Loader2 className="h-3.5 w-3.5 animate-spin text-holo-bright" />;
    case "failed":
      return <X className="h-3.5 w-3.5 text-red-400" />;
    case "awaiting_integration":
      return <PlugZap className="h-3.5 w-3.5 text-amber-300" />;
    case "skipped":
      return <Minus className="h-3.5 w-3.5 text-holo/40" />;
    default:
      return <CircleDashed className="h-3.5 w-3.5 text-holo/30" />;
  }
}

export function WorkflowMonitor({ workflowId }: { workflowId: string | null }) {
  const setView = useJarvisStore((s) => s.setView);
  const bumpActivity = useJarvisStore((s) => s.bumpActivity);
  const [workflow, setWorkflow] = useState<WorkflowDto | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const refresh = useCallback(async () => {
    if (!workflowId) return;
    try {
      const data = await api.get<{ workflow: WorkflowDto }>(`/api/workflows/${workflowId}`);
      setWorkflow(data.workflow);
    } catch {
      // silent
    }
  }, [workflowId]);

  useEffect(() => {
    if (!workflowId) {
      setWorkflow(null);
      return;
    }
    void refresh();
    pollRef.current = setInterval(() => {
      void refresh();
    }, 1600);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [workflowId, refresh]);

  // stop polling once the workflow settles
  useEffect(() => {
    if (workflow && !ACTIVE_STATUSES.has(workflow.status)) {
      if (pollRef.current) clearInterval(pollRef.current);
      bumpActivity();
    }
  }, [workflow, bumpActivity]);

  const cancel = async () => {
    if (!workflowId) return;
    setCancelling(true);
    try {
      await api.post(`/api/workflows/${workflowId}`, { action: "cancel" });
      toast.info("Workflow cancelled");
      await refresh();
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setCancelling(false);
    }
  };

  return (
    <HudPanel
      title="Workflow Monitor"
      bodyClassName="p-2"
      actions={
        workflow && ACTIVE_STATUSES.has(workflow.status) ? (
          <button
            onClick={cancel}
            disabled={cancelling}
            className="flex items-center gap-1 font-tech text-[10px] uppercase tracking-[0.2em] text-holo/50 transition hover:text-red-300"
          >
            {cancelling ? <Loader2 className="h-3 w-3 animate-spin" /> : <Square className="h-3 w-3" />}
            Cancel
          </button>
        ) : null
      }
    >
      {!workflow ? (
        <p className="px-2 py-3 text-center text-xs text-holo/40">
          No active workflow — assign JARVIS a multi-step task
        </p>
      ) : (
        <div className="space-y-2 p-1">
          <div className="flex items-center justify-between gap-2">
            <p className="min-w-0 truncate text-sm font-medium text-foreground/90">{workflow.title}</p>
            <span
              className={cn(
                "shrink-0 border px-1.5 py-0.5 font-tech text-[9px] uppercase tracking-[0.15em]",
                STATUS_BADGE[workflow.status]?.cls ?? "text-holo/60 border-holo/30"
              )}
            >
              {STATUS_BADGE[workflow.status]?.label ?? workflow.status}
            </span>
          </div>

          {workflow.mode === "simulation" && (
            <p className="font-tech text-[9px] uppercase tracking-[0.2em] text-amber-300/70">
              Simulation run — no external systems contacted
            </p>
          )}

          {/* progress bar */}
          <div className="h-1 w-full overflow-hidden rounded-full bg-holo/10">
            <div
              className="h-full rounded-full bg-gradient-to-r from-holo-deep via-holo to-gold transition-all duration-500"
              style={{ width: `${workflow.progress}%` }}
            />
          </div>

          <ul className="space-y-1">
            {workflow.steps.map((s) => (
              <li key={s.id} className="flex items-center gap-2">
                <StepIcon status={s.status} />
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate text-xs",
                    s.status === "completed"
                      ? "text-foreground/75"
                      : s.status === "running"
                        ? "text-holo-bright"
                        : s.status === "awaiting_integration"
                          ? "text-amber-300"
                          : "text-holo/45"
                  )}
                  title={s.description}
                >
                  {s.name}
                  {s.requiresIntegration ? ` · ${s.requiresIntegration}` : ""}
                </span>
                {s.status === "completed" && s.output && "simulated" in s.output && (
                  <span className="font-tech text-[8px] uppercase tracking-wider text-amber-300/60">sim</span>
                )}
              </li>
            ))}
          </ul>

          <button
            onClick={() => setView("workflows")}
            className="w-full py-1 text-center font-tech text-[10px] uppercase tracking-[0.2em] text-holo/50 transition hover:text-holo"
          >
            Open execution centre →
          </button>
        </div>
      )}
    </HudPanel>
  );
}
