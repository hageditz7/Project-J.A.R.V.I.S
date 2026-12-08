"use client";

let activeUtterance: SpeechSynthesisUtterance | null = null;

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

/** Speak locally through the browser's speech engine. Audio never leaves the device. */
export function speakBrowserText(
  text: string,
  rate = 1,
  signal?: AbortSignal,
): Promise<void> {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return Promise.reject(new Error("Browser speech synthesis is not supported"));
  }
  window.speechSynthesis.cancel();
  return new Promise((resolve, reject) => {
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
  activeUtterance = null;
}
