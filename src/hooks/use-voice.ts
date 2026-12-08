"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { audioBus, resetAudioBus, WAVE_BINS } from "@/lib/audio-bus";
import { useJarvisStore } from "@/store/jarvis-store";

/** Split text into TTS-sized chunks at sentence boundaries. */
function chunkText(text: string, max = 950): string[] {
  const sentences = text.match(/[^.!?\n]+[.!?]*\s*/g) ?? [text];
  const chunks: string[] = [];
  let current = "";
  for (const sentence of sentences) {
    if ((current + sentence).length <= max) {
      current += sentence;
    } else {
      if (current.trim()) chunks.push(current.trim());
      current = sentence.length > max ? "" : sentence;
      if (sentence.length > max) {
        // hard split of an oversized sentence
        for (let i = 0; i < sentence.length; i += max) {
          chunks.push(sentence.slice(i, i + max).trim());
        }
      }
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks.filter(Boolean);
}

/** Encode an AudioBuffer as a 16-bit PCM WAV Blob. */
function encodeWav(buffer: AudioBuffer): Blob {
  const numChannels = 1;
  const sampleRate = buffer.sampleRate;
  const length = buffer.length;
  const channel = buffer.getChannelData(0);
  const bytesPerSample = 2;
  const dataSize = length * bytesPerSample;
  const arrayBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(arrayBuffer);
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * bytesPerSample, true);
  view.setUint16(32, bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);
  let offset = 44;
  for (let i = 0; i < length; i++) {
    const s = Math.max(-1, Math.min(1, channel[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return new Blob([arrayBuffer], { type: "audio/wav" });
}

/** Downmix + downsample a decoded buffer to 16 kHz mono for ASR. */
async function toMono16k(blob: Blob): Promise<Blob> {
  const arrayBuffer = await blob.arrayBuffer();
  const ctx = new AudioContext();
  const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
  await ctx.close();
  const targetRate = 16000;
  const offline = new OfflineAudioContext(
    1,
    Math.max(1, Math.ceil(decoded.duration * targetRate)),
    targetRate
  );
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start();
  const rendered = await offline.startRendering();
  return encodeWav(rendered);
}

export function useVoice() {
  const setJarvisState = useJarvisStore((s) => s.setJarvisState);
  const [isRecording, setIsRecording] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isProcessingAudio, setIsProcessingAudio] = useState(false);

  const [isSupported] = useState(() => {
    if (typeof window === "undefined") return false;
    return (
      !!navigator.mediaDevices?.getUserMedia &&
      typeof MediaRecorder !== "undefined" &&
      typeof AudioContext !== "undefined"
    );
  });

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const micStreamRef = useRef<MediaStream | null>(null);
  const meterCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number>(0);
  const startingRef = useRef(false); // getUserMedia is in flight
  const recordStartRef = useRef(0); // ms timestamp of last recording start
  const micMaxRmsRef = useRef(0); // loudest raw RMS seen during recording

  // persistent TTS playback chain (element + analyser created once)
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const ttsCtxRef = useRef<AudioContext | null>(null);
  const ttsAnalyserRef = useRef<AnalyserNode | null>(null);
  const ttsUrlRef = useRef<string | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const speakTokenRef = useRef(0);

  const stopMeterLoop = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;
  }, []);

  const startMeterLoop = useCallback(
    (analyser: AnalyserNode, source: "mic" | "tts") => {
      const freq = new Uint8Array(analyser.frequencyBinCount);
      const time = new Uint8Array(analyser.fftSize);
      const tick = () => {
        analyser.getByteFrequencyData(freq);
        analyser.getByteTimeDomainData(time);
        // RMS level
        let sum = 0;
        for (let i = 0; i < time.length; i++) {
          const v = (time[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / time.length);
        if (source === "mic" && rms > micMaxRmsRef.current) {
          micMaxRmsRef.current = rms; // silence diagnostics for push-to-talk
        }
        audioBus.source = source;
        audioBus.level = Math.min(1, rms * 3.2);
        // wave bins (log-ish sampling of lower spectrum)
        const bins = Math.min(freq.length, 128);
        for (let i = 0; i < WAVE_BINS; i++) {
          const idx = Math.floor(Math.pow(i / WAVE_BINS, 1.4) * bins);
          audioBus.wave[i] = freq[idx] / 255;
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      tick();
    },
    []
  );

  const cleanupMic = useCallback(() => {
    stopMeterLoop();
    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;
    if (meterCtxRef.current && meterCtxRef.current.state !== "closed") {
      void meterCtxRef.current.close();
    }
    meterCtxRef.current = null;
    resetAudioBus();
  }, [stopMeterLoop]);

  // ------------------------------------------------------------------
  // Microphone → ASR
  // ------------------------------------------------------------------
  const startListening = useCallback(async () => {
    if (!isSupported || isRecording || startingRef.current) return;
    startingRef.current = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      micStreamRef.current = stream;

      const ctx = new AudioContext();
      meterCtxRef.current = ctx;
      const sourceNode = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      sourceNode.connect(analyser);
      micMaxRmsRef.current = 0;
      startMeterLoop(analyser, "mic");

      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : undefined;
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorderRef.current = recorder;
      recorder.start();
      recordStartRef.current = Date.now();
      setIsRecording(true);
      setJarvisState("listening");
    } finally {
      startingRef.current = false;
    }
  }, [isSupported, isRecording, setJarvisState, startMeterLoop]);

  const stopListening = useCallback(async (): Promise<string> => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === "inactive") {
      cleanupMic();
      setIsRecording(false);
      return "";
    }
    setIsProcessingAudio(true);
    const blob = await new Promise<Blob>((resolve) => {
      recorder.onstop = () => resolve(new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" }));
      recorder.stop();
    });
    cleanupMic();
    setIsRecording(false);
    setJarvisState("thinking");

    try {
      // Diagnose the two common "nothing came back" cases up front so the
      // user gets an actionable message instead of a vague "No speech".
      const durationMs = recordStartRef.current ? Date.now() - recordStartRef.current : 0;
      if (durationMs < 400) {
        throw new Error("Recording too short — tap the mic, say your command, then tap again");
      }
      if (micMaxRmsRef.current < 0.004) {
        throw new Error(
          "Microphone heard only silence — check the input device or speak louder",
        );
      }
      const wav = await toMono16k(blob);
      const form = new FormData();
      form.append("audio", wav, "speech.wav");
      const res = await fetch("/api/asr", { method: "POST", body: form });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error ?? "Speech recognition failed");
      }
      const data = (await res.json()) as { text: string };
      return (data.text ?? "").trim();
    } catch (error) {
      console.error("[voice] ASR failed:", error);
      throw error;
    } finally {
      setIsProcessingAudio(false);
    }
  }, [cleanupMic, setJarvisState]);

  // ------------------------------------------------------------------
  // TTS playback
  // ------------------------------------------------------------------
  const ensureTtsChain = useCallback(() => {
    if (!audioElRef.current) {
      const el = new Audio();
      el.crossOrigin = "anonymous";
      audioElRef.current = el;
    }
    if (!ttsCtxRef.current) {
      const ctx = new AudioContext();
      ttsCtxRef.current = ctx;
      const source = ctx.createMediaElementSource(audioElRef.current);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      analyser.connect(ctx.destination);
      ttsAnalyserRef.current = analyser;
    }
    return { el: audioElRef.current, analyser: ttsAnalyserRef.current! };
  }, []);

  const stopSpeaking = useCallback(() => {
    speakTokenRef.current++; // invalidate any ongoing speak() loop
    ttsAbortRef.current?.abort();
    ttsAbortRef.current = null;
    if (audioElRef.current) {
      audioElRef.current.pause();
    }
    if (ttsUrlRef.current) {
      URL.revokeObjectURL(ttsUrlRef.current);
      ttsUrlRef.current = null;
    }
    stopMeterLoop();
    resetAudioBus();
    setIsSpeaking(false);
  }, [stopMeterLoop]);

  /**
   * Speak text through the TTS pipeline. Resolves when playback finishes
   * (or immediately if interrupted). Returns false when interrupted.
   * `voice` selects the z-ai voice (applied server-side, along with speed).
   */
  const speak = useCallback(
    async (text: string, speed = 1, voice?: string): Promise<boolean> => {
      const trimmed = text.trim();
      if (!trimmed) return true;
      const token = ++speakTokenRef.current;
      stopMeterLoop();
      setIsSpeaking(true);
      setJarvisState("speaking");

      try {
        const { el, analyser } = ensureTtsChain();
        if (ttsCtxRef.current?.state === "suspended") {
          await ttsCtxRef.current.resume();
        }
        const chunks = chunkText(trimmed);
        for (const chunk of chunks) {
          if (speakTokenRef.current !== token) return false;
          const abort = new AbortController();
          ttsAbortRef.current = abort;
          const res = await fetch("/api/tts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: chunk, speed, voice }),
            signal: abort.signal,
          });
          if (!res.ok) throw new Error("Voice synthesis failed");
          const blob = await res.blob();
          if (ttsUrlRef.current) URL.revokeObjectURL(ttsUrlRef.current);
          const url = URL.createObjectURL(blob);
          ttsUrlRef.current = url;
          el.src = url;
          // speed is applied server-side by z-ai; keep local rate neutral
          el.playbackRate = 1;
          startMeterLoop(analyser, "tts");
          await new Promise<void>((resolve, reject) => {
            const onEnd = () => {
              el.removeEventListener("ended", onEnd);
              el.removeEventListener("error", onError);
              resolve();
            };
            const onError = () => {
              el.removeEventListener("ended", onEnd);
              el.removeEventListener("error", onError);
              reject(new Error("Audio playback failed"));
            };
            el.addEventListener("ended", onEnd);
            el.addEventListener("error", onError);
            void el.play().catch(reject);
          });
        }
        return speakTokenRef.current === token;
      } catch (error) {
        // AbortError = user interrupted; anything else is a real fault
        if ((error as Error)?.name !== "AbortError") {
          console.error("[voice] TTS failed:", error);
        }
        return false;
      } finally {
        if (speakTokenRef.current === token) {
          stopMeterLoop();
          resetAudioBus();
          setIsSpeaking(false);
        }
      }
    },
    [ensureTtsChain, setJarvisState, startMeterLoop, stopMeterLoop]
  );

  // cleanup on unmount
  useEffect(() => {
    return () => {
      stopSpeaking();
      cleanupMic();
      if (ttsCtxRef.current && ttsCtxRef.current.state !== "closed") {
        void ttsCtxRef.current.close();
      }
    };
  }, [cleanupMic, stopSpeaking]);

  return {
    isSupported,
    isRecording,
    isSpeaking,
    isProcessingAudio,
    startListening,
    stopListening,
    speak,
    stopSpeaking,
  };
}
