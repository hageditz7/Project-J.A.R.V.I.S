"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { IntegrationIcon } from "@/components/hud/IntegrationIcon";
import { StatusDot } from "@/components/hud/indicators";
import { api } from "@/lib/api-client";
import { useJarvisStore } from "@/store/jarvis-store";
import type {
  IntegrationDto,
  IntegrationMode,
  IntegrationProvider,
  IntegrationStatus,
} from "@/lib/types";
import { cn } from "@/lib/utils";

const PROVIDER_ICON: Record<IntegrationProvider, string> = {
  gmail: "mail",
  gcalendar: "calendar",
  gdrive: "hard-drive",
  whatsapp: "message-circle",
};

const STATUS_LABEL: Record<IntegrationStatus, string> = {
  connected: "Connected",
  awaiting_configuration: "Setup",
  disconnected: "Ready",
};

export default function PluginsView() {
  const bumpIntegrations = useJarvisStore((s) => s.bumpIntegrations);
  const bumpActivity = useJarvisStore((s) => s.bumpActivity);
  const [integrations, setIntegrations] = useState<IntegrationDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dialogProvider, setDialogProvider] = useState<IntegrationProvider | null>(null);
  const [pendingMode, setPendingMode] = useState<IntegrationMode | null>(null);
  const [busyProvider, setBusyProvider] = useState<IntegrationProvider | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.get<{ integrations: IntegrationDto[] }>("/api/integrations");
      setIntegrations(data.integrations);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const dialogIntegration = integrations.find((i) => i.provider === dialogProvider) ?? null;

  const connect = async (mode: IntegrationMode) => {
    if (!dialogProvider || pendingMode) return;
    setPendingMode(mode);
    try {
      await api.post(`/api/integrations/${dialogProvider}`, { mode });
      toast.success("Plugin connected");
      bumpIntegrations();
      bumpActivity();
      setDialogProvider(null);
      await load();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setPendingMode(null);
    }
  };

  const disconnect = async (provider: IntegrationProvider) => {
    if (busyProvider) return;
    setBusyProvider(provider);
    try {
      await api.del(`/api/integrations/${provider}`);
      toast.info("Plugin disconnected");
      bumpIntegrations();
      bumpActivity();
      await load();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusyProvider(null);
    }
  };

  const showSkeletons = loading && integrations.length === 0;
  const showError = !loading && error !== null && integrations.length === 0;

  return (
    <div className="flex h-full flex-col gap-4 p-4 md:p-6">
      <h1 className="font-tech text-xs uppercase tracking-[0.3em] text-holo/70">Plugins</h1>

      {showSkeletons && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="hud-panel clip-corner h-48 animate-pulse" />
          ))}
        </div>
      )}

      {showError && (
        <div className="flex flex-1 flex-col items-center justify-center gap-3">
          <p className="font-tech text-[10px] uppercase tracking-[0.2em] text-holo/40">{error}</p>
          <button
            type="button"
            onClick={() => void load()}
            className="font-tech text-[10px] uppercase tracking-[0.2em] text-holo/60 transition hover:text-holo"
          >
            Retry
          </button>
        </div>
      )}

      {!showSkeletons && !showError && integrations.length === 0 && (
        <p className="font-tech text-[10px] uppercase tracking-[0.2em] text-holo/40">
          No plugins available
        </p>
      )}

      {!showSkeletons && !showError && integrations.length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {integrations.map((plugin) => {
            const connected = plugin.status === "connected";
            return (
              <div
                key={plugin.provider}
                className="hud-panel clip-corner flex flex-col items-center gap-3 p-4 text-center"
              >
                <IntegrationIcon
                  icon={PROVIDER_ICON[plugin.provider]}
                  className="h-10 w-10 text-holo"
                />
                <p className="text-sm font-semibold text-foreground/95">{plugin.name}</p>

                <div className="flex items-center gap-1.5">
                  <StatusDot status={plugin.status} />
                  <span className="font-tech text-[10px] uppercase tracking-[0.2em] text-holo/60">
                    {STATUS_LABEL[plugin.status]}
                  </span>
                  {connected && (
                    <span
                      className={cn(
                        "clip-corner-sm border px-1 py-px font-tech text-[8px] uppercase tracking-[0.15em]",
                        plugin.mode === "live"
                          ? "border-gold/40 text-gold"
                          : "border-holo/25 text-holo/50"
                      )}
                    >
                      {plugin.mode === "live" ? "Live" : "Sim"}
                    </span>
                  )}
                </div>

                {connected ? (
                  <button
                    type="button"
                    onClick={() => void disconnect(plugin.provider)}
                    disabled={busyProvider === plugin.provider}
                    className="clip-corner-sm flex items-center gap-1.5 border border-red-500/30 px-4 py-1.5 font-tech text-[10px] uppercase tracking-[0.15em] text-red-300/80 transition hover:bg-red-500/10 disabled:opacity-50"
                  >
                    {busyProvider === plugin.provider && (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    )}
                    Disconnect
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setDialogProvider(plugin.provider)}
                    className="clip-corner-sm border border-holo/30 px-4 py-1.5 font-tech text-[10px] uppercase tracking-[0.15em] text-holo/80 transition hover:bg-holo/10"
                  >
                    Connect
                  </button>
                )}

                {connected && plugin.accountLabel && (
                  <p className="w-full max-w-full truncate text-[10px] text-holo/40">
                    {plugin.accountLabel}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      <Dialog
        open={dialogProvider !== null}
        onOpenChange={(open) => !open && setDialogProvider(null)}
      >
        <DialogContent className="border-holo/30 bg-popover/95 sm:max-w-xs">
          {dialogIntegration && (
            <>
              <DialogHeader>
                <DialogTitle className="font-tech text-xs uppercase tracking-[0.3em] text-holo">
                  Connect {dialogIntegration.name}
                </DialogTitle>
                <DialogDescription className="sr-only">
                  Choose a connection mode
                </DialogDescription>
              </DialogHeader>
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => void connect("simulation")}
                  disabled={pendingMode !== null}
                  className="clip-corner-sm flex w-full flex-col items-center gap-1 border border-holo/30 bg-holo/10 px-4 py-4 transition hover:bg-holo/20 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span className="flex items-center gap-2 text-sm font-semibold text-holo">
                    {pendingMode === "simulation" && (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    )}
                    Simulated
                  </span>
                  <span className="font-tech text-[9px] uppercase tracking-[0.2em] text-holo/50">
                    Safe test mode
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void connect("live")}
                  disabled={pendingMode !== null}
                  className="clip-corner-sm flex w-full flex-col items-center gap-1 border border-gold/40 bg-gold/5 px-4 py-4 transition hover:bg-gold/10 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span className="flex items-center gap-2 text-sm font-semibold text-gold">
                    {pendingMode === "live" && <Loader2 className="h-4 w-4 animate-spin" />}
                    Live
                  </span>
                  <span className="font-tech text-[9px] uppercase tracking-[0.2em] text-gold/50">
                    Real account
                  </span>
                </button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
