import { NextResponse } from "next/server";
import ZAI from "z-ai-web-dev-sdk";
import { AuthError, requireUser } from "@/lib/auth";
import { deepgramTranscribe } from "@/lib/deepgram";

// Multipart uploads must never be cached or statically evaluated.
export const dynamic = "force-dynamic";

const MAX_AUDIO_BYTES = 15 * 1024 * 1024; // 15MB

/**
 * Transcribe a recorded voice command.
 * Accepts multipart/form-data with an 'audio' file field (WAV/WebM/etc., <15MB)
 * and returns the recognized text. Empty transcript resolves to { text: "" }.
 * Primary engine: z-ai ASR (free, built-in). Fallback: Deepgram STT when a
 * key is configured.
 */
export async function POST(req: Request) {
  try {
    await requireUser();

    const form = await req.formData().catch(() => null);
    if (!form) {
      return NextResponse.json(
        { error: "Expected multipart/form-data with an 'audio' field" },
        { status: 400 },
      );
    }

    const file = form.get("audio");
    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: "Missing 'audio' file field" },
        { status: 400 },
      );
    }

    if (file.size === 0) {
      return NextResponse.json({ error: "Audio file is empty" }, { status: 400 });
    }

    if (file.size >= MAX_AUDIO_BYTES) {
      return NextResponse.json(
        { error: "Audio file exceeds the 15MB limit" },
        { status: 413 },
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(new Uint8Array(arrayBuffer));

    // ---- Fish Audio speech-to-text (preferred when FISH_API_KEY is configured) ----
    if (process.env.FISH_API_KEY) {
      try {
        const upload = new FormData();
        upload.append("audio", new Blob([buffer], { type: file.type || "audio/wav" }), file.name || "speech.wav");
        upload.append("ignore_timestamps", "true");
        upload.append("tag_audio_events", "false");
        const response = await fetch("https://api.fish.audio/v1/asr", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${process.env.FISH_API_KEY}`,
            model: process.env.FISH_ASR_MODEL || "transcribe-2-pro",
          },
          body: upload,
          cache: "no-store",
        });
        if (response.ok) {
          const transcript = (await response.json()) as { text?: string };
          return NextResponse.json({ text: (transcript.text ?? "").trim(), engine: "fish-audio" });
        }
        const detail = await response.text().catch(() => "");
        console.error("[api/asr] Fish Audio failure:", response.status, detail.slice(0, 400));
      } catch (error) {
        console.error("[api/asr] Fish Audio request failed; trying fallback:", error);
      }
    }

    // ---- Groq Whisper fallback (when configured) ----
    if (process.env.GROQ_API_KEY && process.env.GROQ_STT_ENABLED === "true") {
      try {
        const audio = new Blob([buffer], { type: file.type || "audio/wav" });
        const upload = new FormData();
        upload.append("file", audio, file.name || "speech.wav");
        upload.append("model", process.env.GROQ_STT_MODEL || "whisper-large-v3-turbo");
        upload.append("response_format", "json");
        const response = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
          method: "POST",
          headers: { Authorization: "Bearer " + process.env.GROQ_API_KEY },
          body: upload,
          cache: "no-store",
        });
        if (!response.ok) throw new Error("Groq Whisper failed (" + response.status + "): " + await response.text());
        const transcript = (await response.json()) as { text?: string };
        return NextResponse.json({ text: (transcript.text ?? "").trim(), engine: "groq-whisper" });
      } catch (error) {
        console.error("[api/asr] Groq Whisper failure; trying built-in ASR:", error);
      }
    }

    // ---- Primary: z-ai ASR (free, built-in) ----
    try {
      const zai = await ZAI.create();
      const asr: { text?: unknown } = await zai.audio.asr.create({
        file_base64: buffer.toString("base64"),
      });
      const text = typeof asr.text === "string" ? asr.text.trim() : "";
      if (text) {
        return NextResponse.json({ text, engine: "z-ai" });
      }
      // Empty transcript — the audio was probably silence. Return it directly
      // unless a Deepgram key exists (let Deepgram double-check).
      if (!process.env.DEEPGRAM_API_KEY) {
        return NextResponse.json({ text: "", engine: "z-ai" });
      }
    } catch (error) {
      console.error("[api/asr] z-ai failure:", error);
    }

    // ---- Fallback: Deepgram prerecorded STT ----
    try {
      const transcript = await deepgramTranscribe(buffer, file.type || "audio/wav");
      if (transcript !== null) {
        return NextResponse.json({ text: transcript, engine: "deepgram" });
      }
    } catch (error) {
      console.error("[api/asr] Deepgram failure:", error);
    }

    return NextResponse.json({ text: "", engine: "none" });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[api/asr]", error);
    return NextResponse.json(
      { error: "Speech recognition unavailable" },
      { status: 502 },
    );
  }
}
