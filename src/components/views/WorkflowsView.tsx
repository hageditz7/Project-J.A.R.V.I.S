"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  CircleDashed,
  Loader2,
  Minus,
  PlugZap,
  RefreshCw,
  RotateCcw,
  Square,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api-client";
import { useJarvisStore } from "@/store/jarvis-store";
import type { WorkflowDto, WorkflowStatus, WorkflowStepDto } from "@/lib/types";
import { cn } from "@/lib/utils";

const ACTIVE = new Set<WorkflowStatus>(["planned", "running", "awaiting_approval"]);
const RETRYABLE = ["failed", "blocked", "cancelled"];

const STATUS_META: Record<string, { label: string; cls: string; dot: string }> = {
  planned: { label: "PLANNED", cls: "text-holo/70 border-holo/30", dot: "bg-holo/50" },
  awaiting_approval: { label: "AWAITING APPROVAL", cls: "text-amber-300 border-amber-400/40", dot: "bg-amber-400 animate-pulse" },
  running: { label: "EXECUTING", cls: "text-holo-bright border-holo/50", dot: "bg-holo animate-pulse" },
  completed: { label: "COMPLETED", cls: "text-emerald-300 border-emerald-400/40", dot: "bg-emerald-400" },
  failed: { label: "FAILED", cls: "text-red-400 border-red-400/40", dot: "bg-red-500" },
  blocked: { label: "BLOCKED", cls: "text-amber-300 border-amber-400/40", dot: "bg-amber-400" },
  cancelled: { label: "CANCELLED", cls: "text-holo/50 border-holo/25", dot: "bg-holo/30" },
};

const FILTERS: { key: "all" | "active" | "completed" | "problems"; label: string }[] = [
  { key: "all", label: "All" },
  { key: "active", label: "Active" },
  { key: "completed", label: "Completed" },
  { key: "problems", label: "Attention" },
];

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

export default function WorkflowsView() {
  const version = useJarvisStore((s) => s.workflowsVersion);
  const bumpWorkflows = useJarvisStore((s) => s.bumpWorkflows);
  const bumpApprovals = useJarvisStore((s) => s.bumpApprovals);
  const bumpActivity = useJarvisStore((s) => s.bumpActivity);

  const [workflows, setWorkflows] = useState<WorkflowDto[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>("all");
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api.get<{ workflows: WorkflowDto[] }>("/api/workflows");
      setWorkflows(data.workflows);
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, version]);

  // poll while any workflow is active
  const hasActive = workflows.some((w) => ACTIVE.has(w.status));
  useEffect(() => {
    if (hasActive) {
      pollRef.current = setInterval(() => void load(), 1800);
    }
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [hasActive, load]);

  const act = async (action: "approve" | "reject" | "retry" | "cancel", id: string) => {
    setActing(true);
    try {
      await api.post(`/api/workflows/${id}`, { action });
      toast.success(
        action === "approve"
          ? "Approved — resuming execution"
          : action === "reject"
            ? "Rejected — workflow halted"
            : action === "retry"
              ? "Retrying workflow"
              : "Workflow cancelled"
      );
      bumpWorkflows();
      bumpApprovals();
      bumpActivity();
      await load();
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setActing(false);
    }
  };

  const filtered = workflows.filter((w) => {
    if (filter === "all") return true;
    if (filter === "active") return ACTIVE.has(w.status);
    if (filter === "completed") return w.status === "completed";
    return ["failed", "blocked", "awaiting_approval"].includes(w.status);
  });

  return (
    <div className="mx-auto h-full max-w-2xl overflow-y-auto p-3 pb-24 scroll-holo lg:pb-6">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-tech text-xs uppercase tracking-[0.3em] text-holo/70">Workflows</h2>
        <button
          onClick={() => void load()}
          aria-label="Refresh"
          className="text-holo/50 transition hover:text-holo"
        >
          <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
        </button>
      </div>

      <div className="mb-3 flex flex-wrap gap-1">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            onClick={() => setFilter(f.key)}
            className={cn(
              "clip-corner-sm px-2.5 py-1 font-tech text-[9px] uppercase tracking-[0.15em] transition",
              filter === f.key
                ? "border border-holo/40 bg-holo/20 text-holo-bright"
                : "border border-holo/15 text-holo/45 hover:text-holo/80"
            )}
          >
            {f.label}
          </button>
        ))}
      </div>

      {loading && workflows.length === 0 ? (
        <div className="flex justify-center py-10">
          <Loader2 className="h-5 w-5 animate-spin text-holo/60" />
        </div>
      ) : filtered.length === 0 ? (
        <p className="py-10 text-center text-sm text-holo/40">No workflows yet</p>
      ) : (
        <ul className="space-y-2.5">
          {filtered.map((w) => {
            const meta = STATUS_META[w.status];
            const expanded = expandedId === w.id;
            const hasActions =
              w.status === "awaiting_approval" || ACTIVE.has(w.status) || RETRYABLE.includes(w.status);
            return (
              <li key={w.id} className="clip-corner-sm border border-holo/15 bg-black/25">
                <button
                  onClick={() => setExpandedId(expanded ? null : w.id)}
                  aria-expanded={expanded}
                  className="w-full p-3 text-left"
                >
                  <div className="flex items-center gap-2">
                    <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", meta.dot)} />
                    <p className="min-w-0 flex-1 truncate text-sm font-medium text-foreground/90">{w.title}</p>
                    <ChevronDown
                      className={cn("h-4 w-4 shrink-0 text-holo/50 transition-transform", expanded && "rotate-180")}
                    />
                  </div>
                  <div className="mt-2.5 h-1 w-full overflow-hidden rounded-full bg-holo/10">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-holo-deep via-holo to-gold transition-all duration-500"
                      style={{ width: `${w.progress}%` }}
                    />
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <span className={cn("border px-1.5 py-0.5 font-tech text-[8px] uppercase tracking-[0.15em]", meta.cls)}>
                      {meta.label}
                    </span>
                    <span className="font-tech text-[9px] text-holo/35">{w.steps.length} steps</span>
                    {w.mode === "simulation" && (
                      <span className="font-tech text-[9px] uppercase tracking-wider text-amber-300/70">SIM</span>
                    )}
                    <span className="flex-1" />
                    <span className="font-tech text-[9px] text-holo/35">
                      {new Date(w.createdAt).toLocaleDateString([], { month: "short", day: "numeric" })}
                    </span>
                  </div>
                </button>

                {expanded && (
                  <div className="border-t border-holo/15 p-3">
                    <p className="truncate text-xs text-holo/50">{w.instruction}</p>
                    <ul className="mt-2 space-y-1.5">
                      {w.steps.map((s) => (
                        <li key={s.id}>
                          <div className="flex items-center gap-2">
                            <StepIcon status={s.status} />
                            <span
                              className={cn(
                                "min-w-0 flex-1 truncate text-xs",
                                s.status === "running"
                                  ? "text-holo-bright"
                                  : s.status === "failed"
                                    ? "text-red-400"
                                    : s.status === "awaiting_integration"
                                      ? "text-amber-300"
                                      : "text-foreground/85"
                              )}
                            >
                              {s.order + 1}. {s.name}
                            </span>
                          </div>
                          {s.error && <p className="mt-0.5 pl-5.5 text-[10px] text-red-400/90">{s.error}</p>}
                        </li>
                      ))}
                    </ul>

                    {hasActions && (
                      <div className="mt-3 flex flex-wrap gap-2 border-t border-holo/10 pt-3">
                        {w.status === "awaiting_approval" && (
                          <>
                            <button
                              onClick={() => void act("approve", w.id)}
                              disabled={acting}
                              className="clip-corner-sm flex items-center gap-1.5 bg-primary px-3 py-1.5 text-xs font-semibold uppercase tracking-wider text-primary-foreground transition hover:bg-holo disabled:opacity-50"
                            >
                              {acting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                              Approve
                            </button>
                            <button
                              onClick={() => void act("reject", w.id)}
                              disabled={acting}
                              className="clip-corner-sm flex items-center gap-1.5 border border-holo/30 px-3 py-1.5 text-xs font-semibold uppercase tracking-wider text-holo/80 transition hover:border-red-400/60 hover:text-red-300 disabled:opacity-50"
                            >
                              <X className="h-3 w-3" /> Reject
                            </button>
                          </>
                        )}
                        {RETRYABLE.includes(w.status) && (
                          <button
                            onClick={() => void act("retry", w.id)}
                            disabled={acting}
                            className="clip-corner-sm flex items-center gap-1.5 border border-holo/30 px-3 py-1.5 text-xs font-semibold uppercase tracking-wider text-holo/80 transition hover:border-holo/60 hover:text-holo disabled:opacity-50"
                          >
                            <RotateCcw className="h-3 w-3" /> Retry
                          </button>
                        )}
                        {ACTIVE.has(w.status) && (
                          <button
                            onClick={() => void act("cancel", w.id)}
                            disabled={acting}
                            className="clip-corner-sm flex items-center gap-1.5 border border-holo/30 px-3 py-1.5 text-xs font-semibold uppercase tracking-wider text-holo/70 transition hover:border-red-400/60 hover:text-red-300 disabled:opacity-50"
                          >
                            <Square className="h-3 w-3" /> Cancel
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
