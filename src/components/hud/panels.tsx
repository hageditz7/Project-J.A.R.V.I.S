"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, X, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { HudPanel } from "@/components/hud/HudPanel";
import { StateChip, StatusDot } from "@/components/hud/indicators";
import { api } from "@/lib/api-client";
import { useJarvisStore } from "@/store/jarvis-store";
import type { ActivityDto, ApprovalDto, IntegrationDto, PreferencesDto, SessionUserDto } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Live clock — DOM-ref updates avoid re-renders. */
function useClock() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const update = () => {
      if (ref.current) {
        ref.current.textContent = new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        });
      }
    };
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, []);
  return ref;
}

export function StatusPanel({
  user,
  preferences,
}: {
  user: SessionUserDto | null;
  preferences: PreferencesDto | null;
}) {
  const jarvisState = useJarvisStore((s) => s.jarvisState);
  const clockRef = useClock();
  return (
    <HudPanel title="System Status" bodyClassName="space-y-2.5 p-3.5">
      <StateChip state={jarvisState} />
      <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 font-tech text-[11px]">
        <span className="text-holo/50">OPERATOR</span>
        <span className="text-right text-holo/90">{user?.name ?? "—"}</span>
        <span className="text-holo/50">LOCAL TIME</span>
        <span ref={clockRef} className="text-right text-holo/90">
          --:--:--
        </span>
        <span className="text-holo/50">WORKFLOW MODE</span>
        <span className={cn("text-right", preferences?.simulationMode ? "text-amber-300" : "text-emerald-300")}>
          {preferences?.simulationMode ? "SIMULATION" : "LIVE"}
        </span>
        <span className="text-holo/50">VOICE LINK</span>
        <span className={cn("text-right", preferences?.voiceEnabled ? "text-holo/90" : "text-holo/40")}>
          {preferences?.voiceEnabled ? "ENABLED" : "MUTED"}
        </span>
      </div>
    </HudPanel>
  );
}

export function ApprovalsPanel() {
  const version = useJarvisStore((s) => s.approvalsVersion);
  const bumpApprovals = useJarvisStore((s) => s.bumpApprovals);
  const bumpWorkflows = useJarvisStore((s) => s.bumpWorkflows);
  const bumpActivity = useJarvisStore((s) => s.bumpActivity);
  const setView = useJarvisStore((s) => s.setView);
  const [approvals, setApprovals] = useState<ApprovalDto[]>([]);
  const [pendingAction, setPendingAction] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api.get<{ approvals: ApprovalDto[] }>("/api/approvals");
      setApprovals(data.approvals);
    } catch {
      // silent — panel refreshes on interval
    }
  }, []);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 5000);
    return () => clearInterval(id);
  }, [load, version]);

  const decide = async (approval: ApprovalDto, action: "approve" | "reject") => {
    setPendingAction(approval.id + action);
    try {
      await api.post(`/api/workflows/${approval.workflowId}`, { action });
      toast.success(
        action === "approve"
          ? "Approved. JARVIS is proceeding."
          : "Rejected. The workflow has been halted."
      );
      bumpApprovals();
      bumpWorkflows();
      bumpActivity();
      await load();
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setPendingAction(null);
    }
  };

  return (
    <HudPanel
      title={`Approvals${approvals.length > 0 ? ` · ${approvals.length}` : ""}`}
      bodyClassName="p-2"
    >
      {approvals.length === 0 ? (
        <p className="px-2 py-3 text-center text-xs text-holo/40">
          No actions awaiting authorization
        </p>
      ) : (
        <ul className="space-y-2">
          {approvals.map((a) => (
            <li key={a.id} className="clip-corner-sm border border-holo/25 bg-holo/5 p-2.5">
              <div className="mb-1 flex items-center gap-2">
                <span
                  className={cn(
                    "font-tech text-[9px] uppercase tracking-[0.2em]",
                    a.type === "EXECUTE" ? "text-red-300" : a.type === "DRAFT" ? "text-gold" : "text-holo/70"
                  )}
                >
                  {a.type} · {a.workflowTitle}
                </span>
              </div>
              <p className="text-sm font-medium leading-snug text-foreground/90">{a.title}</p>
              <p className="mb-2 line-clamp-2 text-xs text-holo/50">{a.description}</p>
              <div className="flex gap-2">
                <button
                  onClick={() => decide(a, "approve")}
                  disabled={pendingAction !== null}
                  className="clip-corner-sm flex flex-1 items-center justify-center gap-1.5 bg-primary/90 px-2 py-1.5 text-xs font-semibold uppercase tracking-wider text-primary-foreground transition hover:bg-primary disabled:opacity-50"
                >
                  {pendingAction === a.id + "approve" ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Check className="h-3 w-3" />
                  )}
                  Approve
                </button>
                <button
                  onClick={() => decide(a, "reject")}
                  disabled={pendingAction !== null}
                  className="clip-corner-sm flex flex-1 items-center justify-center gap-1.5 border border-holo/30 px-2 py-1.5 text-xs font-semibold uppercase tracking-wider text-holo/80 transition hover:border-red-400/60 hover:text-red-300 disabled:opacity-50"
                >
                  {pendingAction === a.id + "reject" ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <X className="h-3 w-3" />
                  )}
                  Reject
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <button
        onClick={() => setView("workflows")}
        className="mt-2 w-full px-2 py-1 text-center font-tech text-[10px] uppercase tracking-[0.2em] text-holo/50 transition hover:text-holo"
      >
        Open execution centre →
      </button>
    </HudPanel>
  );
}

export function ActivityPanel() {
  const version = useJarvisStore((s) => s.activityVersion);
  const [activities, setActivities] = useState<ActivityDto[]>([]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const data = await api.get<{ activities: ActivityDto[] }>("/api/activity?limit=12");
        if (!cancelled) setActivities(data.activities);
      } catch {
        // silent
      }
    };
    void load();
    const id = setInterval(() => void load(), 12000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [version]);

  return (
    <HudPanel title="Recent Activity" bodyClassName="p-2">
      <ul className="max-h-56 space-y-1.5 overflow-y-auto scroll-holo pr-1">
        {activities.length === 0 && (
          <li className="px-2 py-3 text-center text-xs text-holo/40">No activity recorded yet</li>
        )}
        {activities.map((a) => (
          <li key={a.id} className="flex items-start gap-2 px-2 py-1">
            <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-holo/60" />
            <div className="min-w-0">
              <p className="truncate text-xs leading-snug text-foreground/80">{a.message}</p>
              <p className="font-tech text-[9px] uppercase tracking-wider text-holo/40">
                {a.type} · {new Date(a.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </HudPanel>
  );
}

export function IntegrationsMiniPanel() {
  const version = useJarvisStore((s) => s.integrationsVersion);
  const setView = useJarvisStore((s) => s.setView);
  const [integrations, setIntegrations] = useState<IntegrationDto[]>([]);

  useEffect(() => {
    let cancelled = false;
    api
      .get<{ integrations: IntegrationDto[] }>("/api/integrations")
      .then((data) => {
        if (!cancelled) setIntegrations(data.integrations);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [version]);

  return (
    <HudPanel
      title="Integration Grid"
      bodyClassName="p-2"
      actions={
        <button
          onClick={() => setView("integrations")}
          className="font-tech text-[10px] uppercase tracking-[0.2em] text-holo/50 transition hover:text-holo"
        >
          Manage →
        </button>
      }
    >
      <ul className="space-y-1">
        {integrations.map((i) => (
          <li key={i.provider} className="flex items-center justify-between px-2 py-1">
            <span className="text-xs text-foreground/80">{i.name}</span>
            <span className="flex items-center gap-1.5">
              {i.status === "connected" && i.mode === "simulation" && (
                <span className="font-tech text-[9px] uppercase tracking-wider text-amber-300/80">SIM</span>
              )}
              <StatusDot status={i.status} />
            </span>
          </li>
        ))}
      </ul>
    </HudPanel>
  );
}
