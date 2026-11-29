# PROJECT J.A.R.V.I.S

**Just A Rather Very Intelligent System** — an Iron Man-inspired, multi-user AI assistant & workflow automation platform. Voice-first natural-language assistant with a holographic 3D core, plugin system, workflow engine, and real integrations.

## Features

- **Gate View** — minimal entry: sign in or continue as guest (session cookie auth)
- **3D Holographic JARVIS Core** — real-time WebGL core (Three.js / React Three Fiber) with postprocessing
- **Command Center** — conversational assistant with streaming replies, transcript log, and command bar
- **Voice, two ways**
  - *Push-to-talk*: hold the mic, speak, release — MediaRecorder capture, server-side STT
  - *Live voice mode*: continuous hands-free conversation (AudioWorklet mic streaming over WebSocket, non-interrupting state machine: LISTENING → THINKING → SPEAKING), with spoken replies via TTS
- **Workflow Engine** — build, run, and monitor automated workflows (trigger → steps → actions)
- **Plugin System** — extensible capability registry with per-plugin enable/disable
- **Memory** — persistent assistant memory scoped per user
- **Conversations** — full chat history persistence
- **Integrations** — pluggable providers incl. WhatsApp webhook endpoint
- **Approvals & Activity** — human-in-the-loop approval flow and an activity feed
- **Settings** — account, password, assistant preferences; orange/blue dual theme with dark mode

## Tech Stack

| Layer      | Tech                                                              |
| ---------- | ----------------------------------------------------------------- |
| Framework  | Next.js 16 (App Router) + TypeScript 5                            |
| UI         | Tailwind CSS 4, shadcn/ui, Lucide icons, Framer Motion            |
| 3D         | three.js, @react-three/fiber, drei, postprocessing                |
| State      | Zustand (client), TanStack Query (server)                         |
| Database   | Prisma ORM + SQLite (strict per-user tenant isolation)            |
| Voice      | Deepgram STT (streaming WS) + Aura-2 TTS                          |
| Realtime   | Bun WebSocket mini-service (`mini-services/voice-service`)        |
| Gateway    | Caddy (single external port, `XTransformPort` routing)            |
| AI         | z-ai-web-dev-sdk (server-side LLM calls)                          |

## Project Structure

```
src/
  app/            # App Router pages + REST API routes (/api/*)
  components/     # ui/ (shadcn), views/ (app views), hud/, jarvis/
  hooks/          # use-voice (push-to-talk), use-live-voice (live mode), etc.
  lib/            # auth, db, deepgram, jarvis-brain, workflow-engine, ...
  store/          # Zustand store
mini-services/
  voice-service/  # Bun WS service: mic PCM → STT → transcript events → TTS PCM
prisma/
  schema.prisma   # multi-tenant schema (everything scoped by userId)
Caddyfile         # gateway config (WS + port transform routing)
```

## Getting Started

### Prerequisites

- [Bun](https://bun.sh) v1.1+
- A [Deepgram](https://console.deepgram.com) API key (voice features)

### Install & run

```bash
# 1. Install dependencies
bun install

# 2. Configure environment
cp .env.example .env
#   → set DATABASE_URL and DEEPGRAM_API_KEY

# 3. Create the SQLite database
bun run db:push

# 4. Start the web app (http://localhost:3000)
bun run dev

# 5. Start the voice service (port 3031) — in another terminal
cd mini-services/voice-service
bun install
bun run dev
```

The Caddy gateway (`Caddyfile`) forwards `/api/*` to Next.js and browser
WebSocket traffic (`/?XTransformPort=3031`) to the voice service, so the whole
platform is reachable through a single port.

## Environment Variables

| Name               | Description                                            |
| ------------------ | ------------------------------------------------------ |
| `DATABASE_URL`     | Prisma SQLite URL, e.g. `file:../db/custom.db`         |
| `DEEPGRAM_API_KEY` | Deepgram key — powers streaming STT and Aura-2 TTS     |

> Never commit your real `.env`. `.env.example` is provided as a template.

## Voice Architecture (Live Mode)

1. Browser captures mic audio via an AudioWorklet (16 kHz mono PCM)
2. Frames stream over WebSocket through the gateway to `voice-service`
3. Service pipes audio to Deepgram streaming STT (interim + final transcripts)
4. Final utterances are answered by the assistant brain (non-interrupting)
5. Reply text is synthesized with Deepgram Aura-2 TTS and streamed back as PCM
6. Browser plays audio through a dedicated playback bus

## Security Notes

- All assistant data (memories, conversations, workflows, integrations) is
  scoped by `userId` at the API layer — strict tenant isolation.
- Voice WebSocket access requires a short-lived ticket issued after auth.
- `.env`, the SQLite database file, and uploaded media are intentionally
  **not** part of this repository.

## Status

Work in progress — built as a full-stack showcase of a voice-first AI
assistant platform.
