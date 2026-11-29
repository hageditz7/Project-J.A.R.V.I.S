"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { audioBus, resetAudioBus, WAVE_BINS } from "@/lib/audio-bus";
import { splitForSpeech, speakableText } from "@/lib/speech-text";

/**
 * useLiveVoice — Gemini-Live-style continuous voice conversation,
 * powered by the built-in z-ai voice engine (free, no API keys).
 *
 *  - Mic audio is captured by an AudioWorklet as 16kHz linear16 PCM frames
 *  - A client-side energy VAD detects when the user finishes speaking —
 *    JARVIS always waits for you to finish, never talks over you
 *  - Finished utterances are transcribed via POST /api/asr (z-ai ASR)
 *  - Replies are spoken via POST /api/tts (z-ai TTS) with parallel prefetch
 *    and ordered playback so sentences flow naturally
 *  - Barge-in: speak up while JARVIS talks to interrupt it
 *  - Plain HTTP only — no WebSocket relay, nothing to drop or reconnect
 */

export type LiveVoiceStatus = "off" | "connecting" | "listening" | "thinking" | "speaking";

export interface LiveVoiceOptions {
  /** Called with a complete user utterance (VAD finalized it). */
  onUtterance: (text: string) => void;
  /** z-ai voice id, read at request time. */
  getVoice?: () => string;
  /** Playback rate (0.5..2), read at request time (applied server-side). */
  getSpeed?: () => number;
}

const FRAME_SAMPLES = 1024; // 64ms @ 16kHz
const FRAME_MS = 64;

// --- VAD tuning ---
const START_RMS = 0.018; // speech starts above this energy
const END_RMS = 0.01; // speech ends below this energy
const BARGE_RMS = 0.045; // sustained loud mic while JARVIS speaks → interrupt
const START_FRAMES = 2; // ~128ms above start threshold → speech began
const QUIET_FRAMES = 14; // ~900ms below end threshold → user finished
const BARGE_FRAMES = 5; // ~320ms loud while speaking → barge-in
const MIN_SPEECH_MS = 300; // discard shorter blips (clicks, breaths)
const MAX_UTTERANCE_MS = 20000; // hard cap per utterance
const PREROLL_FRAMES = 8; // ~512ms kept before speech starts (no clipped words)

const WORKLET_SRC = `
class JarvisPcmCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buf = new Int16Array(1024);
    this._idx = 0;
    this._pos = 0;
    this._ratio = sampleRate / 16000;
  }
  process(inputs) {
    const input = inputs[0];
    const ch = input && input[0];
    if (!ch) return true;
    while (this._pos < ch.length) {
      const i = Math.floor(this._pos);
      const frac = this._pos - i;
      const next = ch[Math.min(i + 1, ch.length - 1)];
      const s = ch[i] * (1 - frac) + next * frac;
      this._buf[this._idx++] = Math.max(-32768, Math.min(32767, Math.round(s * 32767)));
      if (this._idx >= this._buf.length) {
        this.port.postMessage(this._buf.buffer, [this._buf.buffer]);
        this._buf = new Int16Array(1024);
        this._idx = 0;
      }
      this._pos += this._ratio;
    }
    this._pos -= ch.length;
    return true;
  }
}
registerProcessor("jarvis-pcm-capture", JarvisPcmCapture);
`;

/** Wrap mono 16kHz 16-bit PCM frames in a WAV container. */
function pcmFramesToWavBlob(frames: Int16Array[]): Blob {
  const total = frames.reduce((n, f) => n + f.length, 0);
  const buffer = new ArrayBuffer(44 + total * 2);
  const view = new DataView(buffer);
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + total * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, 16000, true);
  view.setUint32(28, 32000, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, "data");
  view.setUint32(40, total * 2, true);
  let off = 44;
  for (const f of frames) {
    for (let i = 0; i < f.length; i++) view.setInt16(off + i * 2, f[i], true);
    off += f.length * 2;
  }
  return new Blob([buffer], { type: "audio/wav" });
}

function frameRms(frame: Int16Array): number {
  let sum = 0;
  for (let i = 0; i < frame.length; i++) {
    const s = frame[i] / 32768;
    sum += s * s;
  }
  return Math.sqrt(sum / frame.length);
}

export function useLiveVoice({ onUtterance, getVoice, getSpeed }: LiveVoiceOptions) {
  const [status, setStatus] = useState<LiveVoiceStatus>("off");
  const [caption, setCaption] = useState("");
  const [muted, setMuted] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);

  const statusRef = useRef<LiveVoiceStatus>("off");
  const mutedRef = useRef(false);
  const intentionalStopRef = useRef(false);
  const onUtteranceRef = useRef(onUtterance);
  const micRmsRef = useRef(0);

  // --- audio graph refs ---
  const ctxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const workletRef = useRef<AudioWorkletNode | null>(null);
  const micAnalyserRef = useRef<AnalyserNode | null>(null);
  const ttsAnalyserRef = useRef<AnalyserNode | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const rafRef = useRef(0);

  // --- VAD state ---
  const vadPhaseRef = useRef<"idle" | "speech">("idle");
  const prerollRef = useRef<Int16Array[]>([]);
  const utteranceRef = useRef<Int16Array[]>([]);
  const loudRunRef = useRef(0);
  const quietRunRef = useRef(0);
  const speechMsRef = useRef(0);
  const bargeRunRef = useRef(0);
  const finalizeGenRef = useRef(0);

  // --- TTS queue state ---
  const speakGenRef = useRef(0);
  const ttsQueuedRef = useRef(0); // chunks requested, not yet finished
  const ttsActiveRef = useRef(0); // chunks currently playing
  const playingRef = useRef(false);
  const abortsRef = useRef<Set<AbortController>>(new Set());
  const waitersRef = useRef<Array<(completed: boolean) => void>>([]);
  const pendingUtteranceRef = useRef<string | null>(null);
  const ttsUrlRef = useRef<string | null>(null);

  useEffect(() => {
    onUtteranceRef.current = onUtterance;
  }, [onUtterance]);

  // The worklet module URL must live for the whole component lifetime.
  // (Creating it during render + revoking on re-render caused the
  // "Failed to load worklet module script: blob:… (Network error)" bug.)
  const workletUrlRef = useRef<string | null>(null);
  const getWorkletUrl = useCallback(() => {
    if (!workletUrlRef.current) {
      workletUrlRef.current = URL.createObjectURL(
        new Blob([WORKLET_SRC], { type: "application/javascript" }),
      );
    }
    return workletUrlRef.current;
  }, []);

  // ------------------------------------------------------------------
  // state machine
  // ------------------------------------------------------------------
  const transition = useCallback((next: LiveVoiceStatus) => {
    statusRef.current = next;
    setStatus(next);
    if (next === "off") {
      setCaption("");
      resetAudioBus();
    }
  }, []);

  const resolveWaiters = useCallback((completed: boolean) => {
    const waiters = waitersRef.current;
    waitersRef.current = [];
    for (const w of waiters) w(completed);
  }, []);

  const dispatchUtterance = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      transition("thinking");
      setCaption(trimmed);
      onUtteranceRef.current(trimmed);
    },
    [transition],
  );

  const maybeDispatchPending = useCallback(() => {
    const pending = pendingUtteranceRef.current;
    pendingUtteranceRef.current = null;
    if (pending && statusRef.current === "listening") {
      dispatchUtterance(pending);
    }
  }, [dispatchUtterance]);

  const checkIdle = useCallback(() => {
    if (
      statusRef.current === "speaking" &&
      ttsQueuedRef.current === 0 &&
      ttsActiveRef.current === 0 &&
      !playingRef.current
    ) {
      transition("listening");
      setCaption("");
      resolveWaiters(true);
      maybeDispatchPending();
    }
  }, [maybeDispatchPending, resolveWaiters, transition]);

  // ------------------------------------------------------------------
  // utterance finalization → ASR → dispatch
  // ------------------------------------------------------------------
  const finalizeUtterance = useCallback(
    (frames: Int16Array[]) => {
      const gen = ++finalizeGenRef.current;
      // the user spoke over JARVIS — cut the reply off first (barge-in)
      if (statusRef.current === "speaking") {
        stopSpeakingInternal();
      }
      if (statusRef.current === "listening") {
        transition("thinking");
      }
      setCaption("");
      const blob = pcmFramesToWavBlob(frames);
      void (async () => {
        try {
          const form = new FormData();
          form.append("audio", blob, "speech.wav");
          const res = await fetch("/api/asr", { method: "POST", body: form });
          if (!res.ok) throw new Error("transcription failed");
          const data = (await res.json()) as { text?: string };
          const text = (data.text ?? "").trim();
          if (!text) {
            if (gen === finalizeGenRef.current && statusRef.current === "thinking") {
              setLinkError("Didn't catch that — try again");
              transition("listening");
            }
            return;
          }
          if (
            gen === finalizeGenRef.current &&
            (statusRef.current === "thinking" || statusRef.current === "listening")
          ) {
            dispatchUtterance(text);
          } else {
            // the user kept talking while JARVIS was replying — hold it
            pendingUtteranceRef.current = text;
          }
        } catch {
          if (gen === finalizeGenRef.current && statusRef.current === "thinking") {
            setLinkError("Transcription hiccup — try again");
            transition("listening");
          }
        }
      })();
    },
    [dispatchUtterance, transition],
  );

  // NOTE: finalizeUtterance references stopSpeakingInternal (declared below).
  // Both are memoized with stable deps, so the first-render binding is safe.

  // ------------------------------------------------------------------
  // VAD — runs on every 64ms PCM frame from the worklet
  // ------------------------------------------------------------------
  const vadFrame = useCallback(
    (frame: Int16Array) => {
      if (mutedRef.current) {
        prerollRef.current = [];
        return;
      }
      const rms = frameRms(frame);
      const preroll = prerollRef.current;
      preroll.push(frame);
      if (preroll.length > PREROLL_FRAMES) preroll.shift();

      const st = statusRef.current;
      if (vadPhaseRef.current === "idle") {
        // while JARVIS speaks, require louder sustained energy (echo guard)
        const startThresh = st === "speaking" ? BARGE_RMS : START_RMS;
        loudRunRef.current = rms >= startThresh ? loudRunRef.current + 1 : 0;
        if (
          loudRunRef.current >= START_FRAMES &&
          (st === "listening" || st === "thinking" || st === "speaking")
        ) {
          vadPhaseRef.current = "speech";
          utteranceRef.current = preroll.splice(0);
          quietRunRef.current = 0;
          speechMsRef.current = loudRunRef.current * FRAME_MS;
        }
      } else {
        utteranceRef.current.push(frame);
        if (rms >= END_RMS) {
          quietRunRef.current = 0;
          speechMsRef.current += FRAME_MS;
        } else {
          quietRunRef.current++;
        }
        const totalMs = utteranceRef.current.length * FRAME_MS;
        if (quietRunRef.current >= QUIET_FRAMES || totalMs >= MAX_UTTERANCE_MS) {
          const frames = utteranceRef.current;
          utteranceRef.current = [];
          vadPhaseRef.current = "idle";
          loudRunRef.current = 0;
          if (speechMsRef.current >= MIN_SPEECH_MS) {
            finalizeUtterance(frames);
          }
        }
      }
    },
    [finalizeUtterance],
  );

  // ------------------------------------------------------------------
  // TTS playback (parallel prefetch, ordered playback)
  // ------------------------------------------------------------------
  const ensureAudioEl = useCallback(() => {
    if (!audioElRef.current) {
      const el = new Audio();
      el.crossOrigin = "anonymous";
      audioElRef.current = el;
    }
    return audioElRef.current;
  }, []);

  const stopSpeakingInternal = useCallback(() => {
    speakGenRef.current++; // invalidate every queued job
    for (const abort of abortsRef.current) abort.abort();
    abortsRef.current.clear();
    const el = audioElRef.current;
    if (el) el.pause();
    playingRef.current = false;
    ttsQueuedRef.current = 0;
    ttsActiveRef.current = 0;
    if (ttsUrlRef.current) {
      URL.revokeObjectURL(ttsUrlRef.current);
      ttsUrlRef.current = null;
    }
    resolveWaiters(false);
    if (statusRef.current === "speaking") {
      transition("listening");
      maybeDispatchPending();
    }
  }, [maybeDispatchPending, resolveWaiters, transition]);

  /** Stop TTS playback immediately (barge-in / cancel). Public API. */
  const stopSpeaking = stopSpeakingInternal;

  /** Play one prefetched TTS chunk; resolves when it finished (or was cut). */
  const playChunk = useCallback(
    (fetchP: Promise<Blob>, gen: number, abort: AbortController) => {
      return fetchP
        .then(async (blob) => {
          if (gen !== speakGenRef.current || abort.signal.aborted) return;
          ttsActiveRef.current++;
          playingRef.current = true;
          if (ttsUrlRef.current) URL.revokeObjectURL(ttsUrlRef.current);
          const url = URL.createObjectURL(blob);
          ttsUrlRef.current = url;
          const el = ensureAudioEl();
          el.src = url;
          // speed is applied server-side by z-ai; keep local rate neutral
          el.playbackRate = 1;
          await new Promise<void>((resolve) => {
            const done = () => {
              el.removeEventListener("ended", done);
              el.removeEventListener("error", done);
              resolve();
            };
            el.addEventListener("ended", done);
            el.addEventListener("error", done);
            void el.play().catch(done);
          });
          if (ttsUrlRef.current === url) ttsUrlRef.current = null;
          URL.revokeObjectURL(url);
        })
        .catch(() => {
          if (!abort.signal.aborted) {
            setLinkError("Voice synthesis hiccup — continuing");
          }
        })
        .finally(() => {
          ttsActiveRef.current = Math.max(0, ttsActiveRef.current - 1);
          ttsQueuedRef.current = Math.max(0, ttsQueuedRef.current - 1);
          if (ttsQueuedRef.current === 0 && ttsActiveRef.current === 0) {
            playingRef.current = false;
          }
          checkIdle();
        });
    },
    [checkIdle, ensureAudioEl],
  );

  /** Enqueue text to be spoken. Returns immediately. */
  const speak = useCallback(
    (rawText: string) => {
      const text = speakableText(rawText);
      if (!text) return;
      if (statusRef.current === "off") return;
      const chunks = splitForSpeech(text, 900);
      if (chunks.length === 0) return;

      transition("speaking");
      const gen = speakGenRef.current;
      const voice = getVoice?.() ?? "jam";
      const speed = getSpeed?.() ?? 1;
      const abort = new AbortController();
      abortsRef.current.add(abort);

      let chain: Promise<void> = Promise.resolve();
      for (const chunk of chunks) {
        ttsQueuedRef.current++;
        const fetchP = fetch("/api/tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: chunk, speed, voice }),
          signal: abort.signal,
        }).then((res) => {
          if (!res.ok) throw new Error("tts failed");
          return res.blob();
        });
        chain = chain.then(() => playChunk(fetchP, gen, abort));
      }
      void chain.finally(() => {
        abortsRef.current.delete(abort);
      });
    },
    [getSpeed, getVoice, playChunk, transition],
  );

  /**
   * Resolve when everything enqueued so far has finished playing.
   * Resolves false when interrupted (barge-in / stopSpeaking).
   */
  const waitUntilSpoken = useCallback((): Promise<boolean> => {
    if (
      ttsQueuedRef.current === 0 &&
      ttsActiveRef.current === 0 &&
      !playingRef.current
    ) {
      return Promise.resolve(true);
    }
    return new Promise<boolean>((resolve) => {
      waitersRef.current.push(resolve);
    });
  }, []);

  /** CommandCenter calls this after a turn finished (idempotent). */
  const endTurn = useCallback(() => {
    if (statusRef.current !== "thinking") return;
    if (ttsQueuedRef.current > 0 || ttsActiveRef.current > 0 || playingRef.current) {
      // speech still pending — the speaking→listening transition handles it
      return;
    }
    transition("listening");
    setCaption("");
    maybeDispatchPending();
  }, [maybeDispatchPending, transition]);

  // ------------------------------------------------------------------
  // meter loop — feeds the 3D core's audio bus + barge-in watchdog
  // ------------------------------------------------------------------
  const meterTick = useCallback(() => {
    const st = statusRef.current;
    let analyser: AnalyserNode | null = null;
    let source: "mic" | "tts" | "none" = "none";
    if ((st === "listening" || st === "connecting") && micAnalyserRef.current) {
      analyser = micAnalyserRef.current;
      source = "mic";
    } else if (st === "speaking" && ttsAnalyserRef.current) {
      analyser = ttsAnalyserRef.current;
      source = "tts";
    }
    if (!analyser || source === "none") {
      audioBus.source = "none";
      audioBus.level *= 0.9;
    } else {
      const time = new Uint8Array(analyser.fftSize);
      analyser.getByteTimeDomainData(time);
      let sum = 0;
      for (let i = 0; i < time.length; i++) {
        const v = (time[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / time.length);
      if (source === "mic") micRmsRef.current = rms;
      audioBus.source = source;
      audioBus.level = Math.min(1, rms * 3.2);
      const freq = new Uint8Array(analyser.frequencyBinCount);
      analyser.getByteFrequencyData(freq);
      const bins = Math.min(freq.length, 128);
      for (let i = 0; i < WAVE_BINS; i++) {
        const idx = Math.floor(Math.pow(i / WAVE_BINS, 1.4) * bins);
        audioBus.wave[i] = freq[idx] / 255;
      }
    }

    // barge-in watchdog: sustained loud mic energy while JARVIS speaks
    if (st === "speaking" && micAnalyserRef.current && !mutedRef.current) {
      const time = new Uint8Array(micAnalyserRef.current.fftSize);
      micAnalyserRef.current.getByteTimeDomainData(time);
      let sum = 0;
      for (let i = 0; i < time.length; i++) {
        const v = (time[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / time.length);
      micRmsRef.current = rms;
      bargeRunRef.current = rms >= BARGE_RMS ? bargeRunRef.current + 1 : 0;
      if (bargeRunRef.current >= BARGE_FRAMES) {
        bargeRunRef.current = 0;
        stopSpeakingInternal();
      }
    }

    rafRef.current = requestAnimationFrame(meterTick);
  }, [stopSpeakingInternal]);

  // ------------------------------------------------------------------
  // teardown
  // ------------------------------------------------------------------
  const stopAllInternal = useCallback(() => {
    stopSpeakingInternal();
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;
    try {
      workletRef.current?.disconnect();
    } catch {
      // noop
    }
    workletRef.current = null;
    micAnalyserRef.current = null;
    ttsAnalyserRef.current = null;
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current = null;
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (ctxRef.current && ctxRef.current.state !== "closed") {
      void ctxRef.current.close();
    }
    ctxRef.current = null;
    vadPhaseRef.current = "idle";
    utteranceRef.current = [];
    prerollRef.current = [];
    pendingUtteranceRef.current = null;
    transition("off");
  }, [stopSpeakingInternal, transition]);

  /** End the live session and release the microphone. */
  const stop = useCallback(() => {
    intentionalStopRef.current = true;
    stopAllInternal();
    setLinkError(null);
  }, [stopAllInternal]);

  /** Start the live session (must be called from a user gesture). */
  const start = useCallback(async () => {
    if (statusRef.current !== "off") return;
    if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === "undefined") {
      setLinkError("Live voice is not supported in this browser");
      return;
    }
    intentionalStopRef.current = false;
    setLinkError(null);
    transition("connecting");
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
      } catch (micError) {
        const name = (micError as Error)?.name ?? "";
        if (name === "NotAllowedError" || name === "SecurityError") {
          throw new Error(
            "Microphone blocked — allow mic access for this page (embedded previews may need the 'Open in new tab' button)",
          );
        }
        if (name === "NotFoundError" || name === "OverconstrainedError") {
          throw new Error("No microphone found on this device");
        }
        throw micError;
      }
      streamRef.current = stream;

      const ctx = new AudioContext();
      ctxRef.current = ctx;
      // Browsers can hand back a suspended context even after a gesture —
      // resume explicitly or the worklet never pulls mic frames.
      if (ctx.state === "suspended") {
        await ctx.resume();
      }
      try {
        await ctx.audioWorklet.addModule(getWorkletUrl());
      } catch (workletError) {
        console.error("[live-voice] audio worklet failed to load:", workletError);
        throw new Error("Voice engine failed to start — reload the page and try again");
      }

      // mic → worklet → silent sink (keeps the graph pulled)
      const sourceNode = ctx.createMediaStreamSource(stream);
      const worklet = new AudioWorkletNode(ctx, "jarvis-pcm-capture");
      worklet.port.onmessage = (e: MessageEvent) => {
        if (intentionalStopRef.current) return;
        vadFrame(new Int16Array(e.data));
      };
      sourceNode.connect(worklet);
      const sink = ctx.createGain();
      sink.gain.value = 0;
      worklet.connect(sink);
      sink.connect(ctx.destination);
      workletRef.current = worklet;

      // mic analyser (3D core metering + barge-in watchdog)
      const micAnalyser = ctx.createAnalyser();
      micAnalyser.fftSize = 512;
      sourceNode.connect(micAnalyser);
      micAnalyserRef.current = micAnalyser;

      // TTS playback chain — one shared element wired into the same context
      const el = ensureAudioEl();
      const mediaSource = ctx.createMediaElementSource(el);
      const ttsGain = ctx.createGain();
      const ttsAnalyser = ctx.createAnalyser();
      ttsAnalyser.fftSize = 512;
      mediaSource.connect(ttsGain);
      ttsGain.connect(ttsAnalyser);
      ttsAnalyser.connect(ctx.destination);
      ttsAnalyserRef.current = ttsAnalyser;

      // reset VAD + queue state
      vadPhaseRef.current = "idle";
      prerollRef.current = [];
      utteranceRef.current = [];
      loudRunRef.current = 0;
      quietRunRef.current = 0;
      speechMsRef.current = 0;
      bargeRunRef.current = 0;
      pendingUtteranceRef.current = null;

      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(meterTick);

      transition("listening");
    } catch (error) {
      console.error("[live-voice] start failed:", error);
      setLinkError((error as Error)?.message || "Could not start live voice");
      stopAllInternal();
    }
  }, [ensureAudioEl, getWorkletUrl, meterTick, stopAllInternal, transition, vadFrame]);

  const toggleMute = useCallback(() => {
    mutedRef.current = !mutedRef.current;
    setMuted(mutedRef.current);
    if (mutedRef.current) {
      // drop any half-captured speech so unmuting starts clean
      vadPhaseRef.current = "idle";
      utteranceRef.current = [];
      prerollRef.current = [];
      loudRunRef.current = 0;
      bargeRunRef.current = 0;
    }
  }, []);

  // cleanup on unmount
  useEffect(() => {
    return () => {
      intentionalStopRef.current = true;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
      for (const abort of abortsRef.current) abort.abort();
      abortsRef.current.clear();
      streamRef.current?.getTracks().forEach((t) => t.stop());
      if (ctxRef.current && ctxRef.current.state !== "closed") {
        void ctxRef.current.close();
      }
      ctxRef.current = null;
      if (workletUrlRef.current) {
        URL.revokeObjectURL(workletUrlRef.current);
        workletUrlRef.current = null;
      }
    };
  }, []);

  return {
    status,
    caption,
    muted,
    linkError,
    start,
    stop,
    toggleMute,
    speak,
    waitUntilSpoken,
    stopSpeaking,
    endTurn,
    clearLinkError: () => setLinkError(null),
  };
}
