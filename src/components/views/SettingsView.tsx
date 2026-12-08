"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Brain, ChevronRight, KeyRound, Loader2, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/components/ui/slider";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api } from "@/lib/api-client";
import { useJarvisStore } from "@/store/jarvis-store";
import type { PreferencesDto, SessionUserDto } from "@/lib/types";
import { DEFAULT_TTS_VOICE, TTS_VOICES, isSupportedTtsVoice } from "@/lib/types";
import { cn } from "@/lib/utils";

const TIERS = [
  { name: "Core", price: "Free", period: "", tag: "Current", highlight: false },
  { name: "Operator", price: "$19", period: "/mo", tag: "Soon", highlight: true },
  { name: "Command", price: "$49", period: "/mo", tag: "Soon", highlight: false },
];

const labelCls = "font-tech text-[10px] uppercase tracking-[0.2em] text-holo/60";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="font-tech text-xs uppercase tracking-[0.3em] text-holo/70">{title}</h2>
      <div className="hud-panel clip-corner space-y-4 p-4">{children}</div>
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-sm text-foreground/90">{label}</span>
      {children}
    </div>
  );
}

export default function SettingsView() {
  const user = useJarvisStore((s) => s.user);
  const preferences = useJarvisStore((s) => s.preferences);
  const setUser = useJarvisStore((s) => s.setUser);
  const setPreferences = useJarvisStore((s) => s.setPreferences);
  const setView = useJarvisStore((s) => s.setView);

  const [name, setName] = useState(user?.name ?? "");
  const [savingProfile, setSavingProfile] = useState(false);
  const [prefs, setPrefs] = useState<PreferencesDto | null>(preferences);
  const [voiceChoice, setVoiceChoiceState] = useState<string>(DEFAULT_TTS_VOICE);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);

  useEffect(() => {
    const stored = window.localStorage.getItem("jarvis-live-voice");
    setVoiceChoiceState(isSupportedTtsVoice(stored) ? stored : DEFAULT_TTS_VOICE);
  }, []);

  const setVoiceChoice = useCallback((v: string) => {
    if (!isSupportedTtsVoice(v)) return;
    setVoiceChoiceState(v);
    window.localStorage.setItem("jarvis-live-voice", v);
  }, []);

  // sync from store once loaded
  useEffect(() => {
    if (preferences && !prefs) setPrefs(preferences);
    if (user && !name) setName(user.name);
  }, [preferences, user, prefs, name]);

  // load preferences if missing (e.g. direct navigation)
  const loadMe = useCallback(async () => {
    try {
      const data = await api.get<{ user: SessionUserDto; preferences: PreferencesDto }>("/api/auth/me");
      setUser(data.user);
      setPreferences(data.preferences);
      setPrefs(data.preferences);
      setName(data.user.name);
    } catch {
      // session handled at shell level
    }
  }, [setPreferences, setUser]);

  useEffect(() => {
    if (!preferences) void loadMe();
  }, [preferences, loadMe]);

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSavingProfile(true);
    try {
      const data = await api.patch<{ user: SessionUserDto; preferences: PreferencesDto }>(
        "/api/settings",
        { name: name.trim() }
      );
      setUser(data.user);
      toast.success("Profile updated");
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setSavingProfile(false);
    }
  };

  const savePrefs = async (next: PreferencesDto) => {
    setPrefs(next);
    setSavingPrefs(true);
    try {
      const data = await api.patch<{ user: SessionUserDto; preferences: PreferencesDto }>("/api/settings", {
        preferences: {
          voiceEnabled: next.voiceEnabled,
          voiceRate: next.voiceRate,
          personaStyle: next.personaStyle,
          addressAs: next.addressAs,
          simulationMode: next.simulationMode,
          autoApproveRead: next.autoApproveRead,
        },
      });
      setPreferences(data.preferences);
      setPrefs(data.preferences);
      toast.success("Preferences saved");
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setSavingPrefs(false);
    }
  };

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 8) {
      toast.error("New passphrase must be at least 8 characters");
      return;
    }
    setChangingPassword(true);
    try {
      await api.post("/api/settings/password", { currentPassword, newPassword });
      setCurrentPassword("");
      setNewPassword("");
      toast.success("Password updated");
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setChangingPassword(false);
    }
  };

  const prefsLoader = (
    <div className="flex justify-center py-6">
      <Loader2 className="h-5 w-5 animate-spin text-holo/60" />
    </div>
  );

  return (
    <div className="mx-auto h-full max-w-2xl space-y-5 overflow-y-auto p-3 pb-24 scroll-holo lg:pb-6">
      <button
        onClick={() => setView("memory")}
        className="flex w-full items-center gap-3 border border-holo/15 bg-black/25 px-4 py-3 transition hover:bg-holo/10"
      >
        <Brain className="h-4 w-4 text-holo/70" />
        <span className="flex-1 text-left text-sm font-medium text-foreground/90">Memory</span>
        <ChevronRight className="h-4 w-4 text-holo/50" />
      </button>

      <Section title="Profile">
        <form onSubmit={saveProfile} className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="name" className={labelCls}>Name</Label>
            <Input id="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60}
              className="border-holo/25 bg-black/40" />
          </div>
          <div className="space-y-1.5">
            <Label className={labelCls}>Email</Label>
            <Input value={user?.email ?? ""} disabled className="border-holo/15 bg-black/20 text-holo/50" />
          </div>
          <Button type="submit" disabled={savingProfile || !name.trim()}
            className="clip-corner-sm gap-1.5 bg-primary/90 font-semibold uppercase tracking-wider hover:bg-primary">
            {savingProfile ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            Save
          </Button>
        </form>
      </Section>

      <Section title="Voice">
        {!prefs ? prefsLoader : (
          <>
            <Row label="Voice responses">
              <Switch checked={prefs.voiceEnabled} aria-label="Toggle voice responses"
                onCheckedChange={(v) => void savePrefs({ ...prefs, voiceEnabled: v })} />
            </Row>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm text-foreground/90">Speech rate</span>
                <span className="font-tech text-xs text-holo/70">{prefs.voiceRate.toFixed(1)}×</span>
              </div>
              <Slider value={[prefs.voiceRate]} min={0.5} max={2} step={0.1} aria-label="Speech rate"
                onValueCommit={(v) => void savePrefs({ ...prefs, voiceRate: v[0] })}
                onValueChange={(v) => setPrefs({ ...prefs, voiceRate: v[0] })} />
            </div>
            <div className="space-y-2">
              <span className="text-sm text-foreground/90">Synthesizer voice</span>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {TTS_VOICES.map((v) => (
                  <button key={v.id} onClick={() => setVoiceChoice(v.id)} aria-pressed={voiceChoice === v.id}
                    className={cn(
                      "clip-corner-sm border px-3 py-2 text-left transition",
                      voiceChoice === v.id
                        ? "border-holo/70 bg-holo/15"
                        : "border-holo/20 hover:border-holo/45 hover:bg-holo/5"
                    )}>
                    <span className="block font-tech text-xs uppercase tracking-[0.15em] text-holo">{v.label}</span>
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
      </Section>

      <Section title="AI">
        {!prefs ? prefsLoader : (
          <>
            <Row label="Persona">
              <Select value={prefs.personaStyle} aria-label="Persona"
                onValueChange={(v) => void savePrefs({ ...prefs, personaStyle: v as PreferencesDto["personaStyle"] })}>
                <SelectTrigger className="w-[150px] border-holo/25 bg-black/40 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="border-holo/25 bg-popover/95">
                  <SelectItem value="professional">Professional</SelectItem>
                  <SelectItem value="friendly">Friendly</SelectItem>
                  <SelectItem value="concise">Concise</SelectItem>
                </SelectContent>
              </Select>
            </Row>
            <Row label="Address as">
              <Input value={prefs.addressAs} onChange={(e) => setPrefs({ ...prefs, addressAs: e.target.value })}
                onBlur={() => void savePrefs(prefs)} maxLength={40} aria-label="Address as"
                className="w-[150px] border-holo/25 bg-black/40" />
            </Row>
            <Row label="Simulation mode">
              <Switch checked={prefs.simulationMode} aria-label="Toggle simulation mode"
                onCheckedChange={(v) => void savePrefs({ ...prefs, simulationMode: v })} />
            </Row>
            <Row label="Auto-approve READ">
              <Switch checked={prefs.autoApproveRead} aria-label="Toggle auto-approve for read operations"
                onCheckedChange={(v) => void savePrefs({ ...prefs, autoApproveRead: v })} />
            </Row>
            {savingPrefs && (
              <p className="flex items-center gap-1.5 font-tech text-[10px] uppercase tracking-wider text-holo/50">
                <Loader2 className="h-3 w-3 animate-spin" /> Saving
              </p>
            )}
          </>
        )}
      </Section>

      <Section title="Security">
        <form onSubmit={changePassword} className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="current" className={labelCls}>Current password</Label>
            <Input id="current" type="password" value={currentPassword} autoComplete="current-password"
              onChange={(e) => setCurrentPassword(e.target.value)} className="border-holo/25 bg-black/40" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="new" className={labelCls}>New password</Label>
            <Input id="new" type="password" value={newPassword} autoComplete="new-password" minLength={8}
              onChange={(e) => setNewPassword(e.target.value)} className="border-holo/25 bg-black/40" />
          </div>
          <Button type="submit" disabled={changingPassword || !currentPassword || newPassword.length < 8}
            className="clip-corner-sm gap-1.5 bg-primary/90 font-semibold uppercase tracking-wider hover:bg-primary">
            {changingPassword ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <KeyRound className="h-3.5 w-3.5" />}
            Update password
          </Button>
        </form>
      </Section>

      <Section title="Plan">
        <div className="grid gap-3 sm:grid-cols-3">
          {TIERS.map((t) => (
            <div key={t.name}
              className={cn(
                "clip-corner-sm border p-3",
                t.highlight ? "border-holo/50 bg-holo/10" : "border-holo/15 bg-black/25"
              )}>
              <p className="font-display text-sm font-bold text-foreground/95">{t.name}</p>
              <p className="mt-0.5">
                <span className={cn("font-display text-xl", t.highlight ? "text-holo-bright" : "text-foreground/90")}>
                  {t.price}
                </span>
                <span className="text-xs text-holo/45">{t.period}</span>
              </p>
              <span className="mt-1.5 inline-block border border-holo/20 px-1.5 py-0.5 font-tech text-[8px] uppercase tracking-[0.15em] text-holo/50">
                {t.tag}
              </span>
            </div>
          ))}
        </div>
      </Section>
    </div>
  );
}
