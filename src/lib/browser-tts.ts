"use client";

let activeUtterance: SpeechSynthesisUtterance | null = null;
let activeAudio: HTMLAudioElement | null = null;
let activeAudioUrl: string | null = null;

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

function playAudioBlob(blob: Blob, signal?: AbortSignal, sharedAudio?: HTMLAudioElement): Promise<void> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const audio = sharedAudio ?? new Audio(url);
    if (sharedAudio) {
      sharedAudio.src = url;
      sharedAudio.preload = "auto";
    }
    activeAudio = audio;
    activeAudioUrl = url;
    let settled = false;

    const cleanup = () => {
      if (settled) return;
      settled = true;
      audio.onended = null;
      audio.onerror = null;
      signal?.removeEventListener("abort", onAbort);
      if (activeAudio === audio) activeAudio = null;
      if (activeAudioUrl === url) activeAudioUrl = null;
      URL.revokeObjectURL(url);
    };
    const onAbort = () => {
      audio.pause();
      audio.removeAttribute("src");
      cleanup();
      resolve();
    };

    audio.onended = () => {
      cleanup();
      resolve();
    };
    audio.onerror = () => {
      cleanup();
      reject(new Error("Generated audio could not be played"));
    };
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });
    void audio.play().catch((error) => {
      cleanup();
      reject(error);
    });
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
      const blob = await response.blob();
      if (blob.size > 0 && !signal?.aborted) {
        await playAudioBlob(blob, signal, sharedAudio);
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
