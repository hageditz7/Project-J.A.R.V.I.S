// Deepgram voice services — optional fallback helpers for the Next.js API
// routes. The primary voice engine is the built-in z-ai service (free);
// these functions are only exercised when DEEPGRAM_API_KEY is configured.

import { DEFAULT_TTS_VOICE, isSupportedTtsVoice, type TtsVoiceId } from "@/lib/types";

export const isSupportedVoice = isSupportedTtsVoice;
export type DeepgramVoiceId = TtsVoiceId;
export { DEFAULT_TTS_VOICE };

function apiKey(): string {
  const key = process.env.DEEPGRAM_API_KEY;
  if (!key) throw new Error("DEEPGRAM_API_KEY is not configured");
  return key;
}

/**
 * Synthesize speech with Deepgram Aura-2 and wrap the raw 24kHz linear16
 * stream in a WAV container so a plain <audio> element can play it.
 * Optional fallback engine — only used when DEEPGRAM_API_KEY is configured.
 * Returns null when Deepgram fails (caller decides on fallback).
 */
export async function deepgramSpeakWav(
  text: string,
  voice: string,
): Promise<Buffer | null> {
  const res = await fetch(
    `https://api.deepgram.com/v1/speak?model=${encodeURIComponent(voice)}&encoding=linear16&sample_rate=24000&container=none`,
    {
      method: "POST",
      headers: {
        Authorization: `Token ${apiKey()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text }),
    },
  );
  if (!res.ok) {
    console.error("[deepgram/tts] status", res.status, await res.text().catch(() => ""));
    return null;
  }
  const pcm = Buffer.from(await res.arrayBuffer());
  if (pcm.length === 0) return null;
  return wrapPcmInWav(pcm, 24000);
}

/**
 * Transcribe an audio buffer (WAV/WebM/MP3/…) with Deepgram prerecorded STT.
 * Returns the transcript or null when Deepgram fails.
 */
export async function deepgramTranscribe(
  audio: Buffer,
  contentType: string,
): Promise<string | null> {
  const res = await fetch(
    "https://api.deepgram.com/v1/listen?smart_format=true&punctuate=true",
    {
      method: "POST",
      headers: {
        Authorization: `Token ${apiKey()}`,
        "Content-Type": contentType || "audio/wav",
      },
      body: new Uint8Array(audio),
    },
  );
  if (!res.ok) {
    console.error("[deepgram/asr] status", res.status, await res.text().catch(() => ""));
    return null;
  }
  const data = (await res.json()) as {
    results?: { channels?: { alternatives?: { transcript?: string }[] }[] };
  };
  const transcript =
    data.results?.channels?.[0]?.alternatives?.[0]?.transcript ?? "";
  return transcript.trim();
}

/** Build a 44-byte-header WAV around mono 16-bit PCM data. */
function wrapPcmInWav(pcm: Buffer, sampleRate: number): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28); // byte rate
  header.writeUInt16LE(2, 32); // block align
  header.writeUInt16LE(16, 34); // bits per sample
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}
