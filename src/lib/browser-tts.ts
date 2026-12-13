"use client";

let activeUtterance: SpeechSynthesisUtterance | null = null;
let activeAudio: HTMLAudioElement | null = null;
let activeAudioUrl: string | null = null;
let playbackContext: AudioContext | null = null;
let activeBufferSource: AudioBufferSourceNode | null = null;

/** Call directly from a user click to unlock Web Audio before network requests. */
export function primeSpeechAudio(): void {
  if (typeof window === "undefined" || typeof AudioContext === "undefined") return;
  try {
    playbackContext ??= new AudioContext();
    if (playbackContext.state === "suspended") void playbackContext.resume();
  } catch (error) { console.warn("[voice] audio output could not be initialized", error); }
}

/** Pick a British English system voice, preferring commonly masculine names when available. */
export function getBritishVoice(): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  const british = voices.filter((voice) => /^en-GB/i.test(voice.lang));
  const preferred = british.find((voice) =>
    /daniel|george|ryan|arthur|oliver|alfie|male/i.test(voice.name)
  );
  return preferred ?? british[0] ?? voices.find((voice) => /^en/i.test(voice.lang)) ?? null;
}

function playAudioBlob(blob: Blob, signal?: AbortSignal): Promise<void> {
  return new Promise(async (resolve, reject) => {
    let settled = false;
    let source: AudioBufferSourceNode | null = null;
    const cleanup = () => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      if (activeBufferSource === source) activeBufferSource = null;
    };
    const onAbort = () => {
      try { source?.stop(); } catch {}
      cleanup();
      resolve();
    };
    if (signal?.aborted) { onAbort(); return; }
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      playbackContext ??= new AudioContext();
      if (playbackContext.state !== "running") await playbackContext.resume();
      const bytes = await blob.arrayBuffer();
      const decoded = await playbackContext.decodeAudioData(bytes.slice(0));
      if (signal?.aborted) { onAbort(); return; }
      source = playbackContext.createBufferSource();
      source.buffer = decoded;
      source.connect(playbackContext.destination);
      activeBufferSource = source;
      source.onended = () => { cleanup(); resolve(); };
      source.start(0);
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

/**
 * Use the server-side TTS provider (Fish Audio when configured, otherwise the
 * app's existing provider). Fall back to the browser voice if the API is not
 * configured or unavailable. API credentials never enter the browser.
 */
export async function speakBrowserText(
  text: string,
  rate = 1,
  signal?: AbortSignal,
  sharedAudio?: HTMLAudioElement,
): Promise<void> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Audio playback is not available outside the browser"));
  }
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();

  try {
    const response = await fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, speed: Math.min(2, Math.max(0.5, rate)) }),
      signal,
      cache: "no-store",
    });
    if (response.ok) {
      const engine = response.headers.get("X-Voice-Engine");
      if (engine && engine !== "fish-audio") {
        console.warn(`[voice] Fish Audio unavailable; fallback engine active: ${engine}`);
      } else if (engine === "fish-audio") {
        console.info("[voice] Fish Audio is speaking.");
      }
      const blob = await response.blob();
      if (blob.size > 0 && !signal?.aborted) {
        await playAudioBlob(blob, signal);
        return;
      }
    } else {
      console.warn("[voice] server TTS unavailable; using browser voice");
    }
  } catch (error) {
    if (signal?.aborted || (error as Error)?.name === "AbortError") return;
    console.warn("[voice] server TTS failed; using browser voice:", error);
  }

  if (signal?.aborted) return;
  if (!( "speechSynthesis" in window)) {
    throw new Error("Server voice unavailable and browser speech synthesis is unsupported");
  }
  await new Promise<void>((resolve, reject) => {
    const utterance = new SpeechSynthesisUtterance(text);
    activeUtterance = utterance;
    utterance.lang = "en-GB";
    utterance.rate = Math.min(1.35, Math.max(0.75, rate));
    utterance.pitch = 0.92;
    const voice = getBritishVoice();
    if (voice) utterance.voice = voice;

    const cleanup = () => {
      if (activeUtterance === utterance) activeUtterance = null;
      signal?.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      window.speechSynthesis.cancel();
      cleanup();
      resolve();
    };
    utterance.onend = () => {
      cleanup();
      resolve();
    };
    utterance.onerror = (event) => {
      cleanup();
      if (event.error === "canceled" || event.error === "interrupted") resolve();
      else reject(new Error("Browser speech synthesis failed"));
    };
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });
    window.speechSynthesis.speak(utterance);
  });
}

export function cancelBrowserSpeech(): void {
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
  if (activeBufferSource) {
    try { activeBufferSource.stop(); } catch {}
    activeBufferSource = null;
  }
  if (activeAudio) {
    activeAudio.pause();
    activeAudio.removeAttribute("src");
    activeAudio.load();
    activeAudio = null;
  }
  if (activeAudioUrl) {
    URL.revokeObjectURL(activeAudioUrl);
    activeAudioUrl = null;
  }
  activeUtterance = null;
}
