"use client";

import { useState, type FormEvent } from "react";
import Image from "next/image";
import { Ghost, Loader2, LogIn, Mail, User, LockKeyhole, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { JarvisCore } from "@/components/jarvis";
import { useJarvisStore } from "@/store/jarvis-store";
import { api } from "@/lib/api-client";
import { THEMES } from "@/lib/theme";
import type { PreferencesDto, SessionUserDto } from "@/lib/types";
import { cn } from "@/lib/utils";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const INPUT_CLASS =
  "h-10 rounded-sm border-holo/35 bg-black/60 pl-9 text-sm text-foreground placeholder:text-holo/55 focus-visible:border-holo/60 focus-visible:ring-holo/25";

/**
 * App gate — the 3D core is the screen. A single compact glass card offers
 * sign-in, account creation, or a one-tap guest session.
 */
export default function GateView() {
  const setUser = useJarvisStore((s) => s.setUser);
  const setPreferences = useJarvisStore((s) => s.setPreferences);
  const setActiveConversationId = useJarvisStore((s) => s.setActiveConversationId);
  const theme = useJarvisStore((s) => s.theme);
  const setTheme = useJarvisStore((s) => s.setTheme);

  const [mode, setMode] = useState<"login" | "register">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState<null | "form" | "guest">(null);

  const finishSession = async () => {
    // pull full session (user + preferences) — every auth path sets the cookie
    const me = await api.get<{ user: SessionUserDto; preferences: PreferencesDto }>("/api/auth/me");
    setActiveConversationId(null); // fresh identity → fresh session
    setUser(me.user);
    setPreferences(me.preferences);
    toast.success(`Welcome, ${me.user.name}.`);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pending) return;
    setError(null);
    setNotice(null);

    if (mode === "login") {
      if (!EMAIL_PATTERN.test(email.trim())) return setError("Enter a valid email.");
      if (!password) return setError("Enter your password.");
    } else {
      if (!name.trim()) return setError("Enter your name.");
      if (!EMAIL_PATTERN.test(email.trim())) return setError("Enter a valid email.");
      if (password.length < 8) return setError("Password needs 8+ characters.");
    }

    setPending("form");
    try {
      if (mode === "login") {
        await api.post("/api/auth/login", { email: email.trim(), password });
      } else {
        const result = await api.post<{ needsEmailConfirmation?: boolean }>("/api/auth/register", {
          name: name.trim(),
          email: email.trim(),
          password,
        });
        if (result.needsEmailConfirmation) {
          setNotice("Account created. Check your inbox and verify your email, then sign in.");
          return;
        }
      }
      await finishSession();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPending(null);
    }
  };

  const guest = async () => {
    if (pending) return;
    setError(null);
    setPending("guest");
    try {
      await api.post("/api/auth/guest");
      await finishSession();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPending(null);
    }
  };

  return (
    <div className="relative flex h-dvh w-full flex-col overflow-hidden bg-void">
      {/* ambient */}
      <div className="pointer-events-none absolute inset-0 bg-grid" />

      {/* the core IS the screen — fills every inch above the auth card */}
      <div className="pointer-events-auto relative z-0 min-h-0 flex-1">
        <JarvisCore state="idle" interactive className="absolute inset-0" />
      </div>

      {/* theme toggle */}
      <div className="absolute right-4 top-4 z-20 flex items-center gap-2 glass clip-corner-sm px-2.5 py-2">
        {THEMES.map((t) => (
          <button
            key={t}
            onClick={() => setTheme(t)}
            aria-label={`${t} theme`}
            aria-pressed={theme === t}
            className={cn(
              "h-4 w-4 rounded-full border transition",
              t === "orange"
                ? "border-ember/60 bg-[radial-gradient(circle,#ffb454,#ff6b1a)]"
                : "border-holo-deep/60 bg-[radial-gradient(circle,#a8d4ff,#1560ff)]",
              theme === t
                ? "scale-110 shadow-[0_0_10px_var(--holo)] ring-1 ring-holo/70"
                : "opacity-45 hover:opacity-90"
            )}
          />
        ))}
      </div>

      {/* custom hologram logo */}
      <div className="pointer-events-none absolute left-1/2 top-4 z-10 flex -translate-x-1/2 flex-col items-center gap-1.5">
        <Image src="/jarvis-logo.jpg" alt="J.A.R.V.I.S holographic emblem" width={96} height={96} priority unoptimized className="h-14 w-14 rounded-full object-contain opacity-95 drop-shadow-[0_0_20px_rgba(255,160,45,0.45)] sm:h-[4.5rem] sm:w-[4.5rem]" />
        <span className="font-display text-[10px] font-bold tracking-[0.42em] text-glow text-holo-bright">J.A.R.V.I.S</span>
      </div>

      {/* auth card */}
      <div className="relative z-20 flex shrink-0 justify-center px-4 pb-6 sm:pb-10">
        <div className="glass-strong clip-corner w-full max-w-[380px] p-5">
          <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
            {mode === "register" && (
              <div className="relative">
                <User className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-holo/40" />
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Name"
                  aria-label="Name"
                  autoComplete="name"
                  className={INPUT_CLASS + " w-full"}
                />
              </div>
            )}

            <div className="relative">
              <Mail className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-holo/40" />
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email"
                aria-label="Email"
                autoComplete="email"
                className={INPUT_CLASS + " w-full"}
              />
            </div>

            <div className="relative">
              <LockKeyhole className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-holo/40" />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password"
                aria-label="Password"
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                className={INPUT_CLASS + " w-full"}
              />
            </div>

            {error && (
              <p role="alert" className="text-xs text-red-400">
                {error}
              </p>
            )}
            {notice && (
              <p role="status" className="text-xs text-holo-bright">
                {notice}
              </p>
            )}

            <button
              type="submit"
              disabled={pending !== null}
              className="clip-corner-sm flex h-10 items-center justify-center gap-2 bg-primary font-tech text-[11px] uppercase tracking-[0.25em] text-primary-foreground transition hover:opacity-90 disabled:opacity-50"
            >
              {pending === "form" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : mode === "login" ? (
                <LogIn className="h-4 w-4" />
              ) : (
                <UserPlus className="h-4 w-4" />
              )}
              {mode === "login" ? "Sign in" : "Create account"}
            </button>
          </form>

          {/* divider */}
          <div className="my-3 flex items-center gap-3">
            <span className="h-px flex-1 bg-holo/15" />
            <span className="font-tech text-[9px] uppercase tracking-[0.3em] text-holo/35">or</span>
            <span className="h-px flex-1 bg-holo/15" />
          </div>

          <button
            onClick={() => void guest()}
            disabled={pending !== null}
            className="clip-corner-sm flex h-10 w-full items-center justify-center gap-2 border border-holo/30 font-tech text-[11px] uppercase tracking-[0.25em] text-holo/85 transition hover:bg-holo/10 disabled:opacity-50"
          >
            {pending === "guest" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Ghost className="h-4 w-4" />
            )}
            Continue as guest
          </button>

          {/* mode switch */}
          <button
            type="button"
            onClick={() => {
              setMode(mode === "login" ? "register" : "login");
              setError(null);
              setNotice(null);
            }}
            className="mt-3 font-tech text-[10px] uppercase tracking-[0.22em] text-holo/45 transition hover:text-holo"
          >
            {mode === "login" ? "Create an account →" : "← Back to sign in"}
          </button>
        </div>
      </div>
    </div>
  );
}
