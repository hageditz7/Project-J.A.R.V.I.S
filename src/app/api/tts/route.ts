import { NextResponse } from "next/server";
import { z } from "zod";
import ZAI from "z-ai-web-dev-sdk";
import { AuthError, requireUser } from "@/lib/auth";
import { DEFAULT_TTS_VOICE, isSupportedTtsVoice } from "@/lib/types";
import { deepgramSpeakWav } from "@/lib/deepgram";

const ttsSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, "Text is required")
    .max(1000, "Text must be 1000 characters or fewer"),
  speed: z
    .number()
    .min(0.5, "Speed must be between 0.5 and 2")
    .max(2, "Speed must be between 0.5 and 2")
    .default(1),
  voice: z.string().optional(),
});

/** persona → Aura voice for the optional Deepgram fallback path. */
const AURA_FALLBACK: Record<string, string> = {
  jam: "aura-2-orion-en",
  kazi: "aura-2-helios-en",
  tongtong: "aura-2-asteria-en",
  chuichui: "aura-2-thalia-en",
};

function wavResponse(buffer: Buffer, engine: string) {
  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": "audio/wav",
      "Content-Length": String(buffer.length),
      "X-Voice-Engine": engine,
      "Cache-Control": "no-store",
    },
  });
}

/**
 * Synthesize speech for a single text chunk (<= 1000 chars).
 * Primary engine: z-ai TTS (free, built-in, no API key, server-side speed).
 * Optional fallback: Deepgram Aura-2 when DEEPGRAM_API_KEY is configured.
 * The frontend splits longer text and queues the chunks client-side.
 */
export async function POST(req: Request) {
  try {
    await requireUser();

    const body: unknown = await req.json().catch(() => null);
    const result = ttsSchema.safeParse(body);
    if (!result.success) {
      return NextResponse.json(
        { error: result.error.issues[0]?.message ?? "Invalid request" },
        { status: 400 },
      );
    }

    const { text, speed, voice } = result.data;
    const zaiVoice = isSupportedTtsVoice(voice) ? voice : DEFAULT_TTS_VOICE;

    // ---- Primary: z-ai TTS (free, built-in) ----
    try {
      const zai = await ZAI.create();
      const response: Response = await zai.audio.tts.create({
        input: text,
        voice: zaiVoice,
        speed,
        response_format: "wav",
        stream: false,
      });
      if (response.ok) {
        const arrayBuffer = await response.arrayBuffer();
        const buffer = Buffer.from(new Uint8Array(arrayBuffer));
        if (buffer.length > 0) {
          return wavResponse(buffer, "z-ai");
        }
        console.error("[api/tts] z-ai returned an empty audio body");
      } else {
        console.error("[api/tts] z-ai status", response.status);
      }
    } catch (error) {
      console.error("[api/tts] z-ai failure:", error);
    }

    // ---- Optional fallback: Deepgram Aura-2 (only when a key is configured) ----
    if (process.env.DEEPGRAM_API_KEY) {
      try {
        const wav = await deepgramSpeakWav(
          text,
          AURA_FALLBACK[zaiVoice] ?? "aura-2-orion-en",
        );
        if (wav) {
          return wavResponse(wav, "deepgram-aura2");
        }
      } catch (error) {
        console.error("[api/tts] Deepgram fallback failure:", error);
      }
    }

    return NextResponse.json(
      { error: "Voice synthesis unavailable" },
      { status: 502 },
    );
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[api/tts]", error);
    return NextResponse.json(
      { error: "Voice synthesis unavailable" },
      { status: 502 },
    );
  }
}
