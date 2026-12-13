"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Bell,
  Bookmark,
  History,
  Loader2,
  Mic,
  MicOff,
  Plus,
  Radio,
  Square,
  Terminal,
  Volume2,
  VolumeX,
  Workflow as WorkflowIcon,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { JarvisCore } from "@/components/jarvis";
import { StateChip, WaveformBars } from "@/components/hud/indicators";
import { ActivityPanel, ApprovalsPanel } from "@/components/hud/panels";
import { WorkflowMonitor } from "@/components/hud/WorkflowMonitor";
import { HandGestureController } from "@/components/hud/HandGestureController";
import { HologramStage } from "@/components/hud/HologramStage";
import { useVoice } from "@/hooks/use-voice";
import { useLiveVoice } from "@/hooks/use-live-voice";
import { useJarvisStore } from "@/store/jarvis-store";
import { api } from "@/lib/api-client";
import { DEFAULT_TTS_VOICE, isSupportedTtsVoice } from "@/lib/types";
import type { ChatStreamEvent, MessageDto } from "@/lib/types";
import { cn } from "@/lib/utils";
import { stripAudioMarkers } from "@/lib/speech-text";
import { primeSpeechAudio } from "@/lib/browser-tts";

interface LocalMessage extends MessageDto {
  local?: boolean;
}

type VoiceMode = false | "ptt" | "live";

function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

const VOICE_STORAGE_KEY = "jarvis-live-voice";

function loadStoredVoice(): string {
  if (typeof window === "undefined") return DEFAULT_TTS_VOICE;
  const stored = window.localStorage.getItem(VOICE_STORAGE_KEY);
  return isSupportedTtsVoice(stored) ? stored : DEFAULT_TTS_VOICE;
}

export default function CommandCenter() {
  const user = useJarvisStore((s) => s.user);
  const preferences = useJarvisStore((s) => s.preferences);
  const jarvisState = useJarvisStore((s) => s.jarvisState);
  const setJarvisState = useJarvisStore((s) => s.setJarvisState);
  const activeConversationId = useJarvisStore((s) => s.activeConversationId);
  const setActiveConversationId = useJarvisStore((s) => s.setActiveConversationId);
  const bumpActivity = useJarvisStore((s) => s.bumpActivity);
  const bumpWorkflows = useJarvisStore((s) => s.bumpWorkflows);
  const setView = useJarvisStore((s) => s.setView);

  const voice = useVoice();

  const [messages, setMessages] = useState<LocalMessage[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [streamText, setStreamText] = useState("");
  const [input, setInput] = useState("");
  const [conversationTitle, setConversationTitle] = useState("New Session");
  const [activeWorkflowId, setActiveWorkflowId] = useState<string | null>(null);

  // overlay panels (app-like: hidden until asked for)
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [approvalsOpen, setApprovalsOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const streamAreaRef = useRef<HTMLDivElement>(null);
  const streamingRef = useRef(false);
  const liveGreetedRef = useRef(false);
  const selectedVoiceRef = useRef<string>(DEFAULT_TTS_VOICE);
  const preferencesRef = useRef(preferences);

  useEffect(() => {
    preferencesRef.current = preferences;
  }, [preferences]);

  useEffect(() => {
    selectedVoiceRef.current = loadStoredVoice();
  }, []);

  const getVoice = useCallback(() => selectedVoiceRef.current, []);
  const getSpeed = useCallback(() => preferencesRef.current?.voiceRate ?? 1, []);

  // ------------------------------------------------------------------
  // live voice session (Gemini-Live style)
  // ------------------------------------------------------------------
  const sendRef = useRef<(rawText: string, viaVoice: VoiceMode) => Promise<void>>(async () => {});
  const queuedLiveUtteranceRef = useRef<string | null>(null);

  const handleLiveUtterance = useCallback((text: string) => {
    if (streamingRef.current) {
      // a reply is still streaming — hold the utterance and send it right after
      queuedLiveUtteranceRef.current = text;
      return;
    }
    void sendRef.current(text, "live");
  }, []);

  const live = useLiveVoice({
    onUtterance: handleLiveUtterance,
    getVoice,
    getSpeed,
  });

  const liveActive = live.status !== "off";

  // map live status → jarvis visual state
  useEffect(() => {
    if (!liveActive) return;
    if (live.status === "listening") setJarvisState("listening");
    else if (live.status === "speaking") setJarvisState("speaking");
    // "thinking" is set by send(); "connecting" keeps the previous state
  }, [live.status, liveActive, setJarvisState]);

  // surface link errors as toasts (once per message)
  const lastLinkErrorRef = useRef<string | null>(null);
  useEffect(() => {
    if (live.linkError && live.linkError !== lastLinkErrorRef.current) {
      lastLinkErrorRef.current = live.linkError;
      toast.error(live.linkError);
    }
    if (!live.linkError) lastLinkErrorRef.current = null;
  }, [live.linkError]);

  // greet once when the live link first becomes ready
  useEffect(() => {
    if (live.status === "listening" && !liveGreetedRef.current) {
      liveGreetedRef.current = true;
      live.speak("Live link established. Go ahead, I am listening.");
    }
  }, [live.status, live]);

  const toggleLive = useCallback(async () => {
    if (liveActive) {
      live.stop();
      liveGreetedRef.current = false;
      setJarvisState("idle");
      toast.info("Live voice session closed.");
    } else {
      if (voice.isRecording) {
        // avoid double capture paths
        try {
          await voice.stopListening();
        } catch {
          // noop
        }
      }
      await live.start();
    }
  }, [live, liveActive, setJarvisState, voice]);

  // load the active conversation (or a short welcome)
  useEffect(() => {
    if (!activeConversationId) {
      setMessages([
        {
          id: "welcome",
          local: true,
          role: "assistant",
          content: `${greeting()}, ${user?.name ?? "sir"}. Systems online.`,
          meta: null,
          createdAt: new Date().toISOString(),
        },
      ]);
      setConversationTitle("New Session");
      setActiveWorkflowId(null);
      return;
    }
    let cancelled = false;
    api
      .get<{ conversation: { title: string }; messages: MessageDto[] }>(
        `/api/conversations/${activeConversationId}`
      )
      .then((data: { conversation: { title: string }; messages: MessageDto[] }) => {
        if (cancelled) return;
        setMessages(data.messages);
        setConversationTitle(data.conversation.title);
        const wfMessage = [...data.messages].reverse().find((m) => m.meta?.workflowId);
        setActiveWorkflowId(wfMessage?.meta?.workflowId ?? null);
      })
      .catch(() => toast.error("Could not load conversation"));
    return () => {
      cancelled = true;
    };
  }, [activeConversationId, user?.name]);

  // auto-scroll transcript
  useEffect(() => {
    const el = streamAreaRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, streamText, transcriptOpen]);

  // ------------------------------------------------------------------
  // send a command (typed, push-to-talk, or live)
  // ------------------------------------------------------------------
  const send = useCallback(
    async (rawText: string, viaVoice: VoiceMode = false) => {
      const text = rawText.trim();
      if (!text || streamingRef.current) return;
      primeSpeechAudio();

      // Handle appearance commands locally and acknowledge them in JARVIS's voice.
      const seriousMode = /\b(serious mode|serious|stealth mode|red alert mode)\b/i.test(text);
      const coolMode = /\b(cooler jarvis|cool mode|avengers mode|arc reactor mode|blue mode)\b/i.test(text);
      const classicMode = /\b(classic mode|iron man mode|gold mode|orange mode)\b/i.test(text);
      const modeReply = seriousMode
        ? "Switching to serious mode, sir."
        : coolMode
          ? "Engaging Arc Reactor mode, sir."
          : classicMode
            ? "Restoring the classic JARVIS theme, sir."
            : null;

      if (modeReply) {
        useJarvisStore.getState().setTheme(seriousMode ? "red" : coolMode ? "blue" : "orange");
        toast.info(modeReply);
        setInput("");
        setTranscriptOpen(true);
        const timestamp = new Date().toISOString();
        setMessages((current) => [
          ...current,
          {
            id: `local-u-${Date.now()}`,
            local: true,
            role: "user",
            content: text,
            meta: viaVoice ? { voice: true, live: viaVoice === "live" } : null,
            createdAt: timestamp,
          },
          {
            id: `local-a-${Date.now() + 1}`,
            local: true,
            role: "assistant",
            content: modeReply,
            meta: null,
            createdAt: timestamp,
          },
        ]);
        setJarvisState("speaking");
        if (viaVoice === "live") {
          live.speak(modeReply);
          void live.waitUntilSpoken().then(() => setJarvisState("listening"));
        } else if (preferences?.voiceEnabled !== false) {
          void voice.speak(modeReply, preferences?.voiceRate ?? 1, selectedVoiceRef.current)
            .then(() => setJarvisState("idle"));
        } else {
          setJarvisState("idle");
        }
        return;
      }

      // Route simple "show/open/display a model" commands to the local 3D stage.
      // This is a visual command only; it does not launch external applications.
      const visualCommands: Array<[RegExp, "tesseract" | "chair" | "table" | "tree" | "tv" | "phone" | "avengers-tower"]> = [
        [/\b(tesseract|teseract|hypercube|4d cube|cube)\b/i, "tesseract"],
        [/\bchair\b/i, "chair"],
        [/\btable\b/i, "table"],
        [/\b(tree|pine tree|oak)\b/i, "tree"],
        [/\b(tv|television)\b/i, "tv"],
        [/\b(phone|smartphone|mobile)\b/i, "phone"],
        [/\b(avengers tower|stark tower|avengers headquarters)\b/i, "avengers-tower"],
      ];
      if (/\b(show|display|render|project|open|visuali[sz]e|summon|bring up)\b/i.test(text)) {
        const match = visualCommands.find(([pattern]) => pattern.test(text));
        if (match) window.dispatchEvent(new CustomEvent("jarvis-show-model", { detail: { model: match[1] } }));
      }
      streamingRef.current = true;
      setInput("");
      setTranscriptOpen(true);
      setMessages((m) => [
        ...m,
        {
          id: `local-u-${Date.now()}`,
          local: true,
          role: "user",
          content: text,
          meta: viaVoice
            ? { voice: true, live: viaVoice === "live" }
            : null,
          createdAt: new Date().toISOString(),
        },
      ]);
      setStreaming(true);
      setStreamText("");
      setJarvisState("thinking");

      const isLive = viaVoice === "live";
      let acc = "";
      let dispatchedChars = 0; // live mode: chars already sent to TTS
      let wfId: string | null = null;

      /** Live mode: dispatch completed sentences to the TTS queue mid-stream. */
      const dispatchLiveSpeech = (finalFlush: boolean) => {
        if (!isLive) return;
        const pendingText = acc.slice(dispatchedChars);
        if (!pendingText) return;
        if (finalFlush) {
          if (pendingText.trim()) live.speak(pendingText);
          dispatchedChars = acc.length;
          return;
        }
        let cut = -1;
        for (let i = pendingText.length - 2; i >= 0; i--) {
          const c = pendingText[i];
          if (c === "." || c === "!" || c === "?" || c === "\n") {
            cut = i + 1;
            break;
          }
        }
        if (cut > 30) {
          live.speak(pendingText.slice(0, cut));
          dispatchedChars += cut;
        }
      };

      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            conversationId: activeConversationId ?? undefined,
            message: text,
            voice: !!viaVoice,
          }),
        });
        if (!res.ok || !res.body) {
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(data.error ?? "Communication link failure");
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            if (!line.trim()) continue;
            let event: ChatStreamEvent;
            try {
              event = JSON.parse(line) as ChatStreamEvent;
            } catch {
              continue;
            }
            if (event.type === "meta") {
              if (!activeConversationId) setActiveConversationId(event.conversationId);
              setConversationTitle(event.title);
            } else if (event.type === "delta") {
              acc += event.text;
              setStreamText(stripAudioMarkers(acc));
              dispatchLiveSpeech(false);
            } else if (event.type === "workflow") {
              wfId = event.workflow.id;
              setActiveWorkflowId(event.workflow.id);
              setJarvisState("executing");
              bumpWorkflows();
            } else if (event.type === "error") {
              toast.error(event.error);
            }
          }
        }

        const finalText =
          stripAudioMarkers(acc).trim() ||
          "My apologies — the response was lost in transit. Please try again.";
        setMessages((m) => [
          ...m,
          {
            id: `local-a-${Date.now()}`,
            local: true,
            role: "assistant",
            content: stripAudioMarkers(finalText),
            meta: wfId ? { workflowId: wfId } : null,
            createdAt: new Date().toISOString(),
          },
        ]);
        setStreamText("");
        bumpActivity();
        // release the input before the (possibly long) voice reply — users can
        // keep typing while JARVIS speaks; TTS has its own interruption tokens
        streamingRef.current = false;
        setStreaming(false);

        // ---- voice reply ----
        if (isLive) {
          // live mode always speaks (that's the point of the live link)
          dispatchLiveSpeech(true);
          const completed = await live.waitUntilSpoken();
          if (completed) {
            setJarvisState("success");
            setTimeout(() => {
              setJarvisState(liveActive ? "listening" : "idle");
            }, 1200);
          }
        } else if (preferences?.voiceEnabled !== false) {
          const completed = await voice.speak(
            finalText,
            preferences?.voiceRate ?? 1,
            selectedVoiceRef.current
          );
          if (completed) {
            setJarvisState("success");
            setTimeout(() => setJarvisState("idle"), 1500);
          } else {
            setJarvisState("idle");
          }
        } else {
          setJarvisState("idle");
        }
      } catch (error) {
        toast.error((error as Error).message);
        setJarvisState("error");
        setTimeout(() => setJarvisState(liveActive ? "listening" : "idle"), 1800);
      } finally {
        if (streamingRef.current) {
          streamingRef.current = false;
          setStreaming(false);
        }
        if (isLive) {
          live.endTurn();
          const queued = queuedLiveUtteranceRef.current;
          queuedLiveUtteranceRef.current = null;
          if (queued) {
            // the user finished talking while the reply was still streaming
            setTimeout(() => void sendRef.current(queued, "live"), 60);
          }
        }
      }
    },
    [activeConversationId, bumpActivity, bumpWorkflows, live, liveActive, preferences, setActiveConversationId, setJarvisState, voice]
  );

  sendRef.current = send;

  // ------------------------------------------------------------------
  // push-to-talk mic (non-live mode)
  // ------------------------------------------------------------------
  const onMicToggle = useCallback(async () => {
    try {
      if (voice.isSpeaking) {
        voice.stopSpeaking();
        setJarvisState("idle");
        return;
      }
      if (voice.isRecording) {
        const text = await voice.stopListening();
        if (text) {
          await send(text, "ptt");
        } else {
          toast.info("No speech detected");
          setJarvisState("idle");
        }
      } else {
        await voice.startListening();
      }
    } catch (error) {
      toast.error((error as Error).message || "Microphone unavailable");
      setJarvisState("idle");
    }
  }, [send, setJarvisState, voice]);

  const newSession = () => {
    setActiveConversationId(null);
    setTranscriptOpen(false);
    inputRef.current?.focus();
  };

  const busy = streaming || (voice.isProcessingAudio && !liveActive);
  const liveStatusText: Record<typeof live.status, string> = {
    off: "",
    connecting: "ESTABLISHING LIVE LINK…",
    listening: "LISTENING — SPEAK NATURALLY",
    thinking: "PROCESSING…",
    speaking: "SPEAKING — INTERRUPT ANYTIME",
  };

  const messageCount = messages.filter((m) => m.id !== "welcome").length;

  return (
    <div className="relative h-full w-full overflow-hidden">
      <HandGestureController />
      <HologramStage />
      {/* ---------------- the core IS the stage ---------------- */}
      <div className="absolute inset-0 flex items-center justify-center">
        <div className="pointer-events-none absolute inset-0 core-radial" />
        <JarvisCore
          state={jarvisState}
          interactive
          className="h-full w-full max-w-none"
        />
      </div>

      {/* ---------------- transcript toggle chip ---------------- */}
      <button
        onClick={() => setTranscriptOpen((v) => !v)}
        aria-pressed={transcriptOpen}
        className={cn(
          "glass clip-corner-sm absolute left-3 top-3 z-20 flex h-9 items-center gap-2 px-3 font-tech text-[10px] uppercase tracking-[0.2em] transition",
          transcriptOpen ? "text-holo-bright" : "text-holo/70 hover:text-holo"
        )}
      >
        <Terminal className="h-3.5 w-3.5" />
        {conversationTitle === "New Session" ? "Transcript" : conversationTitle}
        {messageCount > 0 && (
          <span className="rounded-full bg-holo/20 px-1.5 py-0.5 text-[9px] text-holo-bright">
            {messageCount}
          </span>
        )}
      </button>

      {/* ---------------- transcript overlay ---------------- */}
      {transcriptOpen && (
        <div className="glass-strong clip-corner absolute bottom-3 left-3 top-14 z-20 flex w-[calc(100%-1.5rem)] max-w-[340px] flex-col">
          <header className="flex items-center justify-between gap-2 border-b border-holo/15 px-3 py-2">
            <span className="truncate font-tech text-[10px] uppercase tracking-[0.2em] text-holo/70">
              {conversationTitle}
            </span>
            <div className="flex shrink-0 items-center gap-1">
              <button
                onClick={newSession}
                title="New session"
                aria-label="New session"
                className="flex h-7 w-7 items-center justify-center text-holo/50 transition hover:text-holo"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => setTranscriptOpen(false)}
                title="Hide transcript"
                aria-label="Hide transcript"
                className="flex h-7 w-7 items-center justify-center text-holo/50 transition hover:text-holo"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </header>
          <div
            ref={streamAreaRef}
            className="fade-top min-h-0 flex-1 space-y-3 overflow-y-auto scroll-holo p-3"
            role="log"
            aria-label="Conversation transcript"
          >
            {messages.map((m) => (
              <div
                key={m.id}
                className={cn("flex flex-col gap-1", m.role === "user" ? "items-end" : "items-start")}
              >
                <span className="font-tech text-[9px] uppercase tracking-[0.25em] text-holo/40">
                  {m.role === "user"
                    ? m.meta?.voice
                      ? m.meta?.live
                        ? "You · live"
                        : "You · voice"
                      : "You"
                    : "JARVIS"}
                </span>
                <div
                  className={cn(
                    "clip-corner-sm max-w-[92%] whitespace-pre-wrap px-3 py-2 text-sm leading-relaxed",
                    m.role === "user"
                      ? "border border-holo/25 bg-holo/10 text-foreground/90"
                      : "border border-holo/15 bg-black/40 text-holo/95"
                  )}
                >
                  {stripAudioMarkers(m.content)}
                </div>
                {m.meta?.workflowId && (
                  <button
                    onClick={() => setView("workflows")}
                    className="mt-0.5 flex items-center gap-1.5 font-tech text-[9px] uppercase tracking-[0.2em] text-gold/80 transition hover:text-gold"
                  >
                    <WorkflowIcon className="h-3 w-3" /> View workflow execution →
                  </button>
                )}
              </div>
            ))}

            {streaming && (
              <div className="flex flex-col items-start gap-1">
                <span className="font-tech text-[9px] uppercase tracking-[0.25em] text-holo/40">
                  JARVIS
                </span>
                <div className="clip-corner-sm max-w-[92%] whitespace-pre-wrap border border-holo/15 bg-black/40 px-3 py-2 text-sm leading-relaxed text-holo/95">
                  {stripAudioMarkers(streamText) || <span className="inline-block animate-pulse text-holo/60">▍</span>}
                  {streamText && <span className="animate-pulse text-holo/60">▍</span>}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ---------------- right overlay tools ---------------- */}
      <div className="absolute right-3 top-3 z-20 flex flex-col items-end gap-2">
        <div className="flex gap-2">
          <button
            onClick={() => {
              setApprovalsOpen((v) => !v);
              setActivityOpen(false);
            }}
            aria-pressed={approvalsOpen}
            aria-label="Approvals"
            className={cn(
              "glass clip-corner-sm flex h-9 w-9 items-center justify-center transition",
              approvalsOpen ? "text-holo-bright" : "text-holo/60 hover:text-holo"
            )}
          >
            <Bell className="h-4 w-4" />
          </button>
          <button
            onClick={() => {
              setActivityOpen((v) => !v);
              setApprovalsOpen(false);
            }}
            aria-pressed={activityOpen}
            aria-label="Activity"
            className={cn(
              "glass clip-corner-sm flex h-9 w-9 items-center justify-center transition",
              activityOpen ? "text-holo-bright" : "text-holo/60 hover:text-holo"
            )}
          >
            <History className="h-4 w-4" />
          </button>
        </div>

        {approvalsOpen && (
          <div className="w-[300px] max-w-[calc(100vw-1.5rem)]">
            <ApprovalsPanel />
          </div>
        )}
        {activityOpen && (
          <div className="w-[300px] max-w-[calc(100vw-1.5rem)]">
            <ActivityPanel />
          </div>
        )}
        {activeWorkflowId && (
          <div className="w-[300px] max-w-[calc(100vw-1.5rem)]">
            <WorkflowMonitor workflowId={activeWorkflowId} />
          </div>
        )}
      </div>

      {/* ---------------- bottom stack: status / caption / input ---------------- */}
      <div className="absolute inset-x-0 bottom-0 z-10 flex flex-col items-center gap-2.5 px-4 pb-4 sm:pb-5">
        <StateChip state={jarvisState} className="justify-center" />

        {/* live caption bar */}
        {liveActive && (
          <div
            className={cn(
              "clip-corner-sm w-full max-w-xl border px-3 py-2 font-tech text-xs transition",
              live.status === "speaking"
                ? "border-gold/40 bg-gold/5 text-gold/90"
                : "border-holo/35 bg-holo/5 text-holo"
            )}
            role="status"
            aria-live="polite"
          >
            <div className="flex items-center gap-2">
              <span
                className={cn(
                  "h-1.5 w-1.5 shrink-0 rounded-full",
                  live.status === "speaking" ? "bg-gold animate-pulse" : "bg-holo animate-pulse"
                )}
              />
              <span className="shrink-0 text-[9px] uppercase tracking-[0.22em] text-holo/60">
                {liveStatusText[live.status]}
              </span>
            </div>
            <p className="mt-1 min-h-[1.2em] leading-relaxed">
              {live.caption || (live.status === "listening" ? "…" : "")}
              {live.status === "listening" && live.caption && (
                <span className="animate-pulse">▍</span>
              )}
            </p>
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send(input);
          }}
          className="w-full max-w-xl"
        >
          <div className="glass-strong clip-corner-sm flex items-center gap-2 px-3 py-2">
            <Terminal className="h-4 w-4 shrink-0 text-holo/60" />
            <input
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                liveActive
                  ? live.status === "listening"
                    ? "Listening — or type…"
                    : "Command JARVIS…"
                  : "Command JARVIS…"
              }
              aria-label="Command input"
              disabled={busy}
              className="min-w-0 flex-1 bg-transparent text-sm text-foreground placeholder:text-holo/35 focus:outline-none disabled:opacity-50"
            />

            {/* voice picker (z-ai engine) */}
            <span className="hidden shrink-0 font-tech text-[9px] uppercase tracking-wider text-holo/60 sm:block">
              EN-GB · SYSTEM VOICE
            </span>

            {/* live session toggle */}
            <button
              type="button"
              onClick={() => { primeSpeechAudio(); void toggleLive(); }}
              aria-pressed={liveActive}
              aria-label={liveActive ? "End live voice session" : "Start live voice session"}
              className={cn(
                "clip-corner-sm flex h-9 shrink-0 items-center gap-1.5 border px-2.5 font-tech text-[10px] uppercase tracking-[0.18em] transition",
                liveActive
                  ? "border-holo bg-holo/25 text-holo-bright animate-pulse-glow"
                  : "border-holo/30 text-holo/80 hover:border-holo/60 hover:bg-holo/10"
              )}
            >
              {live.status === "connecting" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Radio className="h-3.5 w-3.5" />
              )}
              Live
            </button>

            {/* mic: mute toggle in live mode, push-to-talk otherwise */}
            {liveActive ? (
              <button
                type="button"
                onClick={live.toggleMute}
                aria-label={live.muted ? "Unmute microphone" : "Mute microphone"}
                className={cn(
                  "clip-corner-sm flex h-9 w-9 shrink-0 items-center justify-center border transition",
                  live.muted
                    ? "border-red-500/50 bg-red-500/10 text-red-300"
                    : "border-holo bg-holo/25 text-holo-bright animate-pulse-glow"
                )}
              >
                {live.muted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => { primeSpeechAudio(); void onMicToggle(); }}
                disabled={!voice.isSupported || busy}
                aria-label={
                  voice.isRecording ? "Stop recording" : voice.isSpeaking ? "Interrupt speech" : "Start voice input"
                }
                className={cn(
                  "clip-corner-sm flex h-9 w-9 shrink-0 items-center justify-center border transition",
                  voice.isRecording
                    ? "border-holo bg-holo/25 text-holo-bright animate-pulse-glow"
                    : "border-holo/30 text-holo/80 hover:border-holo/60 hover:bg-holo/10",
                  (!voice.isSupported || busy) && "cursor-not-allowed opacity-40"
                )}
              >
                {voice.isSpeaking ? (
                  <Square className="h-4 w-4" />
                ) : voice.isRecording ? (
                  <Square className="h-4 w-4" />
                ) : voice.isProcessingAudio ? (
                  <Bookmark className="h-4 w-4 animate-pulse" />
                ) : (
                  <Mic className="h-4 w-4" />
                )}
              </button>
            )}

            <button
              type="submit"
              disabled={!input.trim() || busy}
              aria-label="Send command"
              className="clip-corner-sm flex h-9 w-9 shrink-0 items-center justify-center bg-primary text-primary-foreground transition hover:opacity-90 disabled:opacity-40"
            >
              <ArrowUp className="h-4 w-4" />
            </button>
          </div>
        </form>

        <div className="flex h-4 items-center gap-3">
          <WaveformBars bars={18} />
          {liveActive && live.muted && (
            <span className="flex items-center gap-1 font-tech text-[10px] uppercase tracking-wider text-red-300/80">
              <VolumeX className="h-3 w-3" /> Mic muted
            </span>
          )}
          {liveActive && !live.muted && (
            <span className="flex items-center gap-1 font-tech text-[10px] uppercase tracking-wider text-holo/50">
              <Volume2 className="h-3 w-3" /> Live voice active
            </span>
          )}
          {!voice.isSupported && !liveActive && (
            <span className="flex items-center gap-1 font-tech text-[10px] uppercase tracking-wider text-holo/40">
              <MicOff className="h-3 w-3" /> Voice unsupported in this browser
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
