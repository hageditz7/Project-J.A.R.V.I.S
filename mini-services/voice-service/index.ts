/**
 * JARVIS voice-service — live voice channel (Gemini-Live-style).
 *
 * Responsibilities:
 *  - Authenticates browsers via one-time tickets issued by the Next.js app
 *    (the Deepgram key never leaves the server side).
 *  - Streams mic audio (16kHz linear16 PCM) to Deepgram streaming STT with
 *    endpointing + VAD so the assistant knows when the user finished talking.
 *  - Streams Deepgram Aura-2 TTS audio (24kHz linear16 PCM) back to the
 *    browser in small chunks for gapless, low-latency playback.
 *
 * Wire protocol (JSON text frames + binary frames):
 *  client → server : {t:"hello", ticket} | {t:"listen_start"} | {t:"listen_stop"}
 *                    | {t:"tts", id, text, voice} | {t:"tts_stop"} | {t:"ping"}
 *  client → server : binary Int16 PCM 16kHz mic frames
 *  server → client : {t:"ready"} | {t:"stt_ready"} | {t:"interim", text}
 *                    | {t:"final", text, speechFinal} | {t:"utterance_end"}
 *                    | {t:"speech_started"} | {t:"stt_closed"}
 *                    | {t:"tts_begin", id} | {t:"tts_end", id}
 *                    | {t:"tts_error", id, message} | {t:"pong"}
 *                    | {t:"error", message}
 *  server → client : binary Int16 PCM 24kHz TTS audio chunks (current tts job)
 */

import type { ServerWebSocket } from "bun";

const PORT = Number(process.env.PORT ?? 3031);
const APP_URL = process.env.JARVIS_APP_URL ?? "http://localhost:3000";

// Fallback env loader: when this service is started from its own directory
// (bun run dev), Bun only reads ./mini-services/voice-service/.env — normally
// a symlink to the project root .env. If that symlink is missing, load the
// root .env directly so DEEPGRAM_API_KEY is always available.
if (!process.env.DEEPGRAM_API_KEY) {
  try {
    const envPath = new URL("../../.env", import.meta.url).pathname;
    const envText = await Bun.file(envPath).text();
    for (const line of envText.split("\n")) {
      const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && process.env[m[1]] === undefined) {
        process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, "");
      }
    }
  } catch {
    // no root .env — rely on real environment variables
  }
}

const DG_KEY = process.env.DEEPGRAM_API_KEY ?? "";

const ALLOWED_VOICES = new Set([
  "aura-2-orion-en",
  "aura-2-helios-en",
  "aura-2-asteria-en",
  "aura-2-thalia-en",
]);
const DEFAULT_VOICE = "aura-2-orion-en";

const STT_URL =
  "wss://api.deepgram.com/v1/listen" +
  "?encoding=linear16&sample_rate=16000&channels=1" +
  "&interim_results=true&endpointing=250&utterance_end_ms=1200" +
  "&vad_events=true&smart_format=true";

interface ClientState {
  authorized: boolean;
  userId: string | null;
  dg: WebSocket | null;
  dgReady: boolean;
  keepAliveTimer: Timer | null;
  ttsAbort: AbortController | null;
  ttsChain: Promise<void>;
  ttsGeneration: number;
  closed: boolean;
}

function log(scope: string, ...args: unknown[]) {
  console.log(`[voice-service ${new Date().toISOString()}] ${scope}`, ...args);
}

/** Verify a one-time ticket against the Next.js app. */
async function verifyTicket(ticket: string): Promise<string | null> {
  try {
    const res = await fetch(
      `${APP_URL}/api/voice/verify?ticket=${encodeURIComponent(ticket)}`,
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; userId?: string };
    return data.ok && data.userId ? data.userId : null;
  } catch (error) {
    log("verifyTicket failed:", error);
    return null;
  }
}

function sendJson(ws: ServerWebSocket<ClientState>, payload: unknown) {
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    // socket may be closing — ignore
  }
}

function openDeepgramStt(ws: ServerWebSocket<ClientState>, state: ClientState) {
  if (state.dg && state.dg.readyState <= 1) return; // already open/connecting

  const dg = new WebSocket(STT_URL, {
    headers: { Authorization: `Token ${DG_KEY}` },
  });
  state.dg = dg;
  state.dgReady = false;

  dg.addEventListener("open", () => {
    if (state.closed) {
      dg.close();
      return;
    }
    state.dgReady = true;
    log(`stt open (user ${state.userId ?? "?"})`);
    sendJson(ws, { t: "stt_ready" });
    // keep the stream healthy during mic mute / silence
    state.keepAliveTimer = setInterval(() => {
      if (dg.readyState === 1) {
        dg.send(JSON.stringify({ type: "KeepAlive" }));
      }
    }, 4000);
  });

  dg.addEventListener("message", (ev: MessageEvent) => {
    if (typeof ev.data !== "string") return;
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(ev.data) as Record<string, unknown>;
    } catch {
      return;
    }
    const type = msg.type as string | undefined;
    if (type === "Results") {
      const alt = (
        (msg.channel as Record<string, unknown> | undefined)?.alternatives as
          | { transcript?: string }[]
          | undefined
      )?.[0];
      const text = (alt?.transcript ?? "").trim();
      if (!text) return;
      const isFinal = msg.is_final === true;
      if (isFinal) {
        sendJson(ws, { t: "final", text, speechFinal: msg.speech_final === true });
      } else {
        sendJson(ws, { t: "interim", text });
      }
    } else if (type === "UtteranceEnd") {
      sendJson(ws, { t: "utterance_end" });
    } else if (type === "SpeechStarted") {
      sendJson(ws, { t: "speech_started" });
    } else if (type === "CloseStream" || type === "Metadata") {
      // ignore
    } else if (type === "Error") {
      const description =
        ((msg as { description?: string }).description as string) ?? "Deepgram error";
      log("stt error:", description);
      sendJson(ws, { t: "error", message: `Speech stream error: ${description}` });
    }
  });

  dg.addEventListener("close", () => {
    if (state.keepAliveTimer) clearInterval(state.keepAliveTimer);
    state.keepAliveTimer = null;
    const wasCurrent = state.dg === dg;
    state.dg = null;
    state.dgReady = false;
    if (wasCurrent && !state.closed) {
      log("stt closed");
      sendJson(ws, { t: "stt_closed" });
    }
  });

  dg.addEventListener("error", () => {
    // close handler will notify the client
    log("stt socket error");
  });
}

function closeDeepgramStt(state: ClientState) {
  const dg = state.dg;
  state.dg = null;
  state.dgReady = false;
  if (state.keepAliveTimer) clearInterval(state.keepAliveTimer);
  state.keepAliveTimer = null;
  if (dg && dg.readyState <= 1) {
    try {
      dg.close();
    } catch {
      // ignore
    }
  }
}

/** Run a single Deepgram Aura TTS job, streaming PCM chunks to the client. */
async function runTtsJob(
  ws: ServerWebSocket<ClientState>,
  state: ClientState,
  id: string,
  text: string,
  voice: string,
): Promise<void> {
  const generation = state.ttsGeneration;
  const abort = new AbortController();
  state.ttsAbort = abort;
  try {
    sendJson(ws, { t: "tts_begin", id });
    const res = await fetch(
      `https://api.deepgram.com/v1/speak?model=${encodeURIComponent(voice)}&encoding=linear16&sample_rate=24000&container=none`,
      {
        method: "POST",
        headers: {
          Authorization: `Token ${DG_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ text }),
        signal: abort.signal,
      },
    );
    if (!res.ok || !res.body) {
      const detail = await res.text().catch(() => "");
      log("tts status", res.status, detail.slice(0, 200));
      sendJson(ws, { t: "tts_error", id, message: "Voice synthesis failed" });
      return;
    }
    // stream chunks as they arrive
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    for (;;) {
      if (state.ttsGeneration !== generation) return; // cancelled
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        try {
          ws.send(value.slice() as Uint8Array);
        } catch {
          return; // client gone
        }
      }
    }
    if (state.ttsGeneration === generation) {
      sendJson(ws, { t: "tts_end", id });
      log(`tts complete id=${id}`);
    }
  } catch (error) {
    if ((error as Error)?.name === "AbortError") {
      sendJson(ws, { t: "tts_end", id }); // treat as completed-but-cancelled
      return;
    }
    log("tts error:", error);
    sendJson(ws, { t: "tts_error", id, message: "Voice synthesis failed" });
  } finally {
    if (state.ttsAbort === abort) state.ttsAbort = null;
  }
}

const server = Bun.serve<{ state: ClientState }>({
  port: PORT,
  fetch(req, server) {
    const url = new URL(req.url);
    if (url.pathname === "/healthz") {
      return new Response(JSON.stringify({ ok: true, service: "voice" }), {
        headers: { "Content-Type": "application/json" },
      });
    }
    const upgraded = server.upgrade(req, { data: { state: newState() } });
    return upgraded
      ? undefined
      : new Response("Expected WebSocket connection", { status: 400 });
  },
  websocket: {
    open(ws) {
      // wait for hello (ticket) before anything else
    },

    async message(ws, message) {
      const state = ws.data.state;
      if (state.closed) return;

      // ---- binary frame: mic PCM → Deepgram ----
      if (typeof message !== "string") {
        if (!state.authorized) return;
        if (state.dg && state.dg.readyState === 1) {
          try {
            state.dg.send(message as ArrayBuffer);
          } catch {
            // upstream gone; client will get stt_closed
          }
        }
        return;
      }

      // ---- text frame: control protocol ----
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(message) as Record<string, unknown>;
      } catch {
        sendJson(ws, { t: "error", message: "Invalid JSON frame" });
        return;
      }
      const kind = msg.t as string | undefined;

      if (kind === "hello") {
        if (state.authorized) return;
        if (!DG_KEY) {
          log("hello rejected: DEEPGRAM_API_KEY not configured");
          sendJson(ws, { t: "error", message: "Voice services not configured on the server" });
          ws.close();
          return;
        }
        const ticket = typeof msg.ticket === "string" ? msg.ticket : "";
        const userId = await verifyTicket(ticket);
        if (!userId) {
          log("hello rejected: invalid ticket");
          sendJson(ws, { t: "error", message: "Authentication failed" });
          ws.close();
          return;
        }
        state.authorized = true;
        state.userId = userId;
        sendJson(ws, { t: "ready" });
        log(`client authorized (${userId})`);
        return;
      }

      if (!state.authorized) {
        sendJson(ws, { t: "error", message: "Say hello first" });
        return;
      }

      switch (kind) {
        case "ping":
          sendJson(ws, { t: "pong" });
          break;

        case "listen_start":
          if (!DG_KEY) {
            sendJson(ws, { t: "error", message: "Voice services not configured" });
            return;
          }
          openDeepgramStt(ws, state);
          break;

        case "listen_stop":
          closeDeepgramStt(state);
          sendJson(ws, { t: "stt_closed" });
          break;

        case "tts": {
          const id = typeof msg.id === "string" ? msg.id : crypto.randomUUID();
          const text = typeof msg.text === "string" ? msg.text.slice(0, 1200).trim() : "";
          const voiceRaw = typeof msg.voice === "string" ? msg.voice : DEFAULT_VOICE;
          const voice = ALLOWED_VOICES.has(voiceRaw) ? voiceRaw : DEFAULT_VOICE;
          if (!text) {
            sendJson(ws, { t: "tts_error", id, message: "Empty text" });
            return;
          }
          // serialize jobs per connection; drop queued jobs when cancelled
          const generation = state.ttsGeneration;
          state.ttsChain = state.ttsChain.then(() => {
            if (state.closed || state.ttsGeneration !== generation) return;
            return runTtsJob(ws, state, id, text, voice);
          });
          break;
        }

        case "tts_stop": {
          state.ttsGeneration++; // invalidate queued jobs
          state.ttsAbort?.abort();
          break;
        }

        default:
          sendJson(ws, { t: "error", message: `Unknown message type: ${String(kind)}` });
      }
    },

    close(ws) {
      const state = ws.data.state;
      state.closed = true;
      state.ttsGeneration++;
      state.ttsAbort?.abort();
      closeDeepgramStt(state);
      log(`client closed (${state.userId ?? "unauthenticated"})`);
    },
  },
});

function newState(): ClientState {
  return {
    authorized: false,
    userId: null,
    dg: null,
    dgReady: false,
    keepAliveTimer: null,
    ttsAbort: null,
    ttsChain: Promise.resolve(),
    ttsGeneration: 0,
    closed: false,
  };
}

log(`listening on :${PORT} (app ${APP_URL})`);
