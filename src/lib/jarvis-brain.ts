import ZAI from "z-ai-web-dev-sdk";
import type { Integration, Memory, Preferences, User } from "@prisma/client";
import { getProviderMeta } from "./integrations-registry";

type ZAIInstance = Awaited<ReturnType<typeof ZAI.create>>;

const globalForZAI = globalThis as unknown as { jarvisZai?: Promise<ZAIInstance> };

/** Lazily-initialized singleton SDK instance (survives dev hot reloads). */
export async function getZAI(): Promise<ZAIInstance> {
  if (!globalForZAI.jarvisZai) {
    globalForZAI.jarvisZai = ZAI.create();
  }
  return globalForZAI.jarvisZai;
}

export interface LLMMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** Robustly extract the first JSON object/array from an LLM response. */
export function extractJson(text: string): unknown {
  const cleaned = text.replace(/```(?:json)?/gi, "").trim();
  const start = cleaned.search(/[{[]/);
  if (start === -1) return null;
  const open = cleaned[start];
  const close = open === "{" ? "}" : "]";
  const end = cleaned.lastIndexOf(close);
  if (end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
}

async function groqRequest(messages: LLMMessage[], stream = false): Promise<Response> {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error("GROQ_API_KEY is not configured");
  return fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: process.env.GROQ_MODEL || "openai/gpt-oss-20b",
      messages,
      stream,
    }),
    cache: "no-store",
  });
}

async function complete(messages: LLMMessage[]): Promise<string> {
  if (process.env.GROQ_API_KEY) {
    const response = await groqRequest(messages);
    if (!response.ok) throw new Error("Groq request failed (" + response.status + "): " + await response.text());
    const data = (await response.json()) as { choices?: { message?: { content?: string } }[] };
    return data.choices?.[0]?.message?.content ?? "";
  }
  const zai = await getZAI();
  const completion = (await zai.chat.completions.create({
    messages,
    thinking: { type: "disabled" },
  })) as { choices?: { message?: { content?: string } }[] };
  return completion.choices?.[0]?.message?.content ?? "";
}

/**
 * Streams a chat completion. Calls onDelta for every text chunk.
 * Returns the full assembled text. Falls back to non-streaming if the
 * backend does not return a stream.
 */
export async function streamChat(
  messages: LLMMessage[],
  onDelta: (text: string) => void
): Promise<string> {
  if (process.env.GROQ_API_KEY) {
    const response = await groqRequest(messages, true);
    if (!response.ok || !response.body) {
      throw new Error("Groq streaming request failed (" + response.status + "): " + await response.text());
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let full = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const payload = trimmed.slice(5).trim();
        if (payload === "[DONE]") continue;
        try {
          const json = JSON.parse(payload) as { choices?: { delta?: { content?: string } }[] };
          const delta = json.choices?.[0]?.delta?.content ?? "";
          if (delta) {
            full += delta;
            onDelta(delta);
          }
        } catch {
          // Ignore incomplete SSE frames.
        }
      }
    }
    return full;
  }

  const zai = await getZAI();
  const result = (await zai.chat.completions.create({
    messages,
    stream: true,
    thinking: { type: "disabled" },
  })) as unknown;

  if (result && typeof (result as ReadableStream).getReader === "function") {
    const reader = (result as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let full = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith(":")) continue;
        if (!trimmed.startsWith("data:")) continue;
        const payload = trimmed.slice(5).trim();
        if (payload === "[DONE]") continue;
        try {
          const json = JSON.parse(payload) as {
            choices?: { delta?: { content?: string }; message?: { content?: string } }[];
          };
          const delta =
            json.choices?.[0]?.delta?.content ?? json.choices?.[0]?.message?.content ?? "";
          if (delta) {
            full += delta;
            onDelta(delta);
          }
        } catch {
          // partial SSE line — ignore
        }
      }
    }
    if (full.trim().length > 0) return full;
    // stream produced nothing readable — fall through to non-streaming retry
  }

  const text = await complete(messages);
  if (text) onDelta(text);
  return text;
}

// ---------------------------------------------------------------------------
// Persona / system prompt
// ---------------------------------------------------------------------------

const STYLE_RULES: Record<string, string> = {
  professional:
    "Tone: precise, efficient, composed. Formal but warm — a world-class chief of staff.",
  friendly:
    "Tone: warm, encouraging, personable. Still crisp and competent — never gushing.",
  concise:
    "Tone: maximally economical. Answer directly in as few words as useful. No filler.",
};

function integrationLine(i: Integration): string {
  const meta = getProviderMeta(i.provider);
  const name = meta?.name ?? i.provider;
  if (i.status === "connected") {
    return `- ${name}: CONNECTED${
      i.mode === "simulation" ? " (simulation mode — external data shown is simulated)" : " (live)"
    }`;
  }
  if (i.status === "awaiting_configuration") {
    return `- ${name}: AWAITING CONFIGURATION (live OAuth credentials pending)`;
  }
  return `- ${name}: NOT CONNECTED`;
}

export async function buildSystemPrompt(params: {
  user: User;
  preferences: Preferences;
  memories: Memory[];
  integrations: Integration[];
}): Promise<string> {
  const { user, preferences, memories, integrations } = params;
  const now = new Date();
  const dateStr = now.toISOString().replace("T", " ").slice(0, 19) + " UTC";

  const memoryBlock =
    memories.length > 0
      ? memories
          .map((m) => `- [${m.category}] (importance ${m.importance}/5) ${m.content}`)
          .join("\n")
      : "- No stored memories yet.";

  const integrationBlock =
    integrations.length > 0
      ? integrations.map(integrationLine).join("\n")
      : "- No integrations connected.";

  return `You are JARVIS, an advanced personal AI assistant operating as a multi-user platform.

IDENTITY
- Sophisticated, composed, precise, with a lightly witty professional steward personality.
- Address the user as "${preferences.addressAs}" where natural (not every sentence).
- ${STYLE_RULES[preferences.personaStyle] ?? STYLE_RULES.professional}

ENVIRONMENT
- Current date/time: ${dateStr}
- User: ${user.name}
- Workflow mode: ${preferences.simulationMode ? "SIMULATION (workflow results are simulated — no real external systems are contacted)" : "LIVE (external actions require connected integrations and explicit approval)"}

CONNECTED INTEGRATIONS
${integrationBlock}

PERSONAL MEMORY
${memoryBlock}

OPERATING RULES (CRITICAL)
1. Honesty about external systems: only state that an email was read, a message sent, or an event created if the platform explicitly confirmed it. NEVER fabricate completed external actions.
2. Multi-step or external tasks (email, calendar, files, WhatsApp) are handled by the WORKFLOW ENGINE: the platform prepares a plan with an approval gate before any consequential action. When given a prepared plan, confirm briefly what you will do and that you will pause for approval.
3. In simulation mode, workflow data is clearly simulated — never present simulated results as real; label them as simulated.
4. Keep responses concise and conversational (typically 2-5 sentences) unless depth is requested. Light markdown is fine (bold, short bullet lists). Never use tables.
5. If asked about your capabilities, describe honestly: natural conversation and reasoning, personal memory, workflow planning and orchestration across connected integrations, voice interaction, and approval-gated execution.`;
}

// ---------------------------------------------------------------------------
// Intent classification
// ---------------------------------------------------------------------------

export async function classifyIntent(message: string): Promise<"conversation" | "workflow"> {
  try {
    const raw = await complete([
      {
        role: "system",
        content:
          'You are the intent router of the JARVIS assistant. Classify the user message. Respond with ONLY JSON: {"type": "conversation"} or {"type": "workflow"}. Choose "workflow" when the message requests multi-step tasks or actions involving external services: email (read/search/summarize/send), calendar (schedule/check/organize meetings), files/documents (find/search/upload), WhatsApp/messages (send/prepare), or any chain of retrieve -> draft -> execute actions. Choose "conversation" for questions, chat, explanations, writing, analysis, reminders about what you can do, or anything that does not require accessing an external service.',
      },
      { role: "user", content: message.slice(0, 1200) },
    ]);
    const parsed = extractJson(raw) as { type?: string } | null;
    if (parsed?.type === "workflow") return "workflow";
    return "conversation";
  } catch (error) {
    console.error("[brain] classifyIntent failed:", error);
    return "conversation";
  }
}

// ---------------------------------------------------------------------------
// Workflow planner
// ---------------------------------------------------------------------------

export interface PlannedStep {
  name: string;
  description: string;
  actionType: "analyze" | "retrieve" | "draft" | "confirm" | "execute" | "report";
  requiresIntegration: string | null;
}

export interface WorkflowPlan {
  title: string;
  steps: PlannedStep[];
}

const VALID_ACTIONS = new Set(["analyze", "retrieve", "draft", "confirm", "execute", "report"]);
const VALID_PROVIDERS = new Set(["gmail", "gcalendar", "gdrive", "whatsapp"]);

export async function planWorkflow(
  instruction: string,
  integrations: Integration[],
  simulationMode: boolean
): Promise<WorkflowPlan> {
  const status = integrations
    .map((i) => `${getProviderMeta(i.provider)?.name ?? i.provider}: ${i.status}${i.mode === "simulation" ? " (simulation)" : ""}`)
    .join("; ") || "none connected";

  const raw = await complete([
    {
      role: "system",
      content: `You are the task planning module of JARVIS. Convert the user instruction into an executable workflow plan.

Respond with ONLY valid JSON:
{"title": "short imperative title, max 60 chars", "steps": [{"name": "short step name (max 50 chars)", "description": "one sentence", "actionType": "analyze|retrieve|draft|confirm|execute|report", "requiresIntegration": "gmail|gcalendar|gdrive|whatsapp or null"}]}

Rules:
- First step: actionType "analyze". Last step: actionType "report".
- "retrieve" (with requiresIntegration) reads external data: search mail (gmail), check calendar (gcalendar), find files (gdrive), read messages (whatsapp).
- "draft" composes content (email replies, WhatsApp text, event details) — requiresIntegration null.
- Insert exactly ONE "confirm" step immediately before the FIRST "execute" step (user approval gate). If there is no execute step, still place one "confirm" before "report" so drafts get reviewed.
- "execute" (with requiresIntegration) performs external actions: send email (gmail), create/modify event (gcalendar), upload file (gdrive), send message (whatsapp).
- Between 3 and 7 steps total.
- Current integration availability: ${status}. Mode: ${simulationMode ? "simulation" : "live"}. You may still plan steps that reference not-connected providers — the engine will block them honestly.`,
    },
    { role: "user", content: instruction.slice(0, 1500) },
  ]);

  const parsed = extractJson(raw) as WorkflowPlan | null;
  return sanitizePlan(parsed, instruction);
}

function sanitizePlan(plan: WorkflowPlan | null, instruction: string): WorkflowPlan {
  const fallback: WorkflowPlan = {
    title: instruction.slice(0, 58) || "Assist with task",
    steps: [
      { name: "Analyze request", description: "Parse the instruction and define the objective.", actionType: "analyze", requiresIntegration: null },
      { name: "Prepare response", description: "Compose the required output.", actionType: "draft", requiresIntegration: null },
      { name: "Review", description: "Present the result for user review.", actionType: "confirm", requiresIntegration: null },
      { name: "Report", description: "Summarize the outcome.", actionType: "report", requiresIntegration: null },
    ],
  };
  if (!plan || !Array.isArray(plan.steps) || plan.steps.length < 2) return fallback;

  const steps: PlannedStep[] = [];
  for (const s of plan.steps.slice(0, 8)) {
    const actionType = VALID_ACTIONS.has(String(s.actionType)) ? (s.actionType as PlannedStep["actionType"]) : "draft";
    let requiresIntegration =
      s.requiresIntegration && VALID_PROVIDERS.has(String(s.requiresIntegration)) ? String(s.requiresIntegration) : null;
    if ((actionType === "retrieve" || actionType === "execute") && !requiresIntegration) {
      requiresIntegration = "gmail";
    }
    if (actionType !== "retrieve" && actionType !== "execute") requiresIntegration = null;
    steps.push({
      name: String(s.name ?? "Step").slice(0, 50),
      description: String(s.description ?? "").slice(0, 220),
      actionType,
      requiresIntegration,
    });
  }

  // enforce analyze first
  if (steps[0].actionType !== "analyze") {
    steps.unshift({ name: "Analyze request", description: "Parse the instruction and define the objective.", actionType: "analyze", requiresIntegration: null });
  }
  // enforce confirm before first execute
  const firstExec = steps.findIndex((s) => s.actionType === "execute");
  if (firstExec !== -1) {
    const hasConfirmBefore = steps.slice(0, firstExec).some((s) => s.actionType === "confirm");
    if (!hasConfirmBefore) {
      steps.splice(firstExec, 0, { name: "Await approval", description: "Present the prepared action for explicit user confirmation.", actionType: "confirm", requiresIntegration: null });
    }
  } else if (!steps.some((s) => s.actionType === "confirm")) {
    steps.push({ name: "Await review", description: "Present the drafts for user review.", actionType: "confirm", requiresIntegration: null });
  }
  // enforce report last
  if (steps[steps.length - 1].actionType !== "report") {
    steps.push({ name: "Report results", description: "Summarize the execution outcome.", actionType: "report", requiresIntegration: null });
  }

  return {
    title: String(plan.title ?? instruction).slice(0, 60) || "Assist with task",
    steps: steps.slice(0, 9),
  };
}

// ---------------------------------------------------------------------------
// Step content generation (simulation-aware)
// ---------------------------------------------------------------------------

export interface StepContext {
  instruction: string;
  workflowTitle: string;
  stepName: string;
  stepDescription: string;
  provider: string | null;
  priorOutputs: { name: string; actionType: string; output: unknown }[];
}

export async function generateStepContent(
  actionType: string,
  ctx: StepContext
): Promise<Record<string, unknown>> {
  const priorSummary = ctx.priorOutputs
    .map((p) => `- ${p.name} (${p.actionType}): ${JSON.stringify(p.output).slice(0, 400)}`)
    .join("\n");

  if (actionType === "analyze") {
    return {
      summary: `Objective parsed: ${ctx.instruction.slice(0, 180)}`,
      context: "Instruction decomposed into executable steps.",
    };
  }

  if (actionType === "execute") {
    return {
      executed: true,
      simulated: true,
      detail: `Simulated execution of "${ctx.stepName}" completed. No external system was contacted — this deployment has no live ${ctx.provider ?? "provider"} credentials.`,
    };
  }

  const prompts: Record<string, string> = {
    retrieve: `Generate a plausible SIMULATED result set for a JARVIS workflow retrieval step.
Provider: ${ctx.provider ?? "generic"}. Workflow instruction: "${ctx.instruction}". Step: ${ctx.stepName} — ${ctx.stepDescription}.
Return ONLY JSON: {"items": [{"title": "string", "detail": "one sentence", "meta": "e.g. sender / date / size"}], "note": "one short line stating these are simulated results for demonstration"}
Provide 3-4 items, realistic and specifically relevant to the instruction (e.g. if the user asked about recruitment client emails, the items must look like recruitment client emails).`,
    draft: `You are JARVIS's drafting module. Compose the draft content this step requires.
Workflow instruction: "${ctx.instruction}". Step: ${ctx.stepName} — ${ctx.stepDescription}.
Retrieval context from earlier steps (may be simulated):
${priorSummary || "(none)"}
Return ONLY JSON: {"draftTitle": "short title", "draftBody": "the full draft content, ready for user review", "note": "one short line clarifying this is a draft awaiting approval — nothing has been sent"}
The draft must be complete and usable (e.g. a full email or message text), tailored to the instruction.`,
    report: `Summarize this completed JARVIS workflow for the user.
Instruction: "${ctx.instruction}". Steps and outputs:
${priorSummary || "(none)"}
Return ONLY JSON: {"report": "2-4 sentences: what was done, clearly flagging which results were simulated and whether anything needs the user's attention"}
Be explicit that simulated outputs did not touch real external systems.`,
  };

  const prompt = prompts[actionType];
  if (!prompt) {
    return { note: `Step "${ctx.stepName}" completed.` };
  }

  try {
    const raw = await complete([
      { role: "system", content: "You produce structured JSON payloads for a workflow engine. Output ONLY the JSON object." },
      { role: "user", content: prompt },
    ]);
    const parsed = extractJson(raw) as Record<string, unknown> | null;
    if (parsed && typeof parsed === "object") {
      return { simulated: true, ...parsed };
    }
    return { text: raw.slice(0, 900) || "No content generated.", simulated: true };
  } catch (error) {
    console.error("[brain] step content failed:", error);
    return { error: "Content generation failed for this step." };
  }
}
