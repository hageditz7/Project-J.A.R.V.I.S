// JARVIS — shared type contracts between API routes and the frontend.

export type JarvisVisualState =
  | "idle"
  | "listening"
  | "thinking"
  | "executing"
  | "speaking"
  | "success"
  | "error";

export const JARVIS_STATE_META: Record<JarvisVisualState, { label: string; hint: string }> = {
  idle: { label: "STANDBY", hint: "Systems nominal — awaiting instruction" },
  listening: { label: "LISTENING", hint: "Audio input active" },
  thinking: { label: "PROCESSING", hint: "Neural pathways engaged" },
  executing: { label: "EXECUTING", hint: "Workflow in progress" },
  speaking: { label: "RESPONDING", hint: "Vocal synthesis active" },
  success: { label: "COMPLETE", hint: "Operation successful" },
  error: { label: "ANOMALY", hint: "Fault detected — see diagnostics" },
};

export interface SessionUserDto {
  id: string;
  email: string;
  name: string;
  createdAt: string;
}

/** Guest accounts are lightweight local sessions (email ends with @jarvis.local). */
export function isGuestUser(user: SessionUserDto | null | undefined): boolean {
  return !!user && user.email.endsWith("@jarvis.local");
}

export type PersonaStyle = "professional" | "friendly" | "concise";

export interface PreferencesDto {
  voiceEnabled: boolean;
  voiceRate: number;
  personaStyle: PersonaStyle;
  addressAs: string;
  simulationMode: boolean;
  autoApproveRead: boolean;
}

export interface ConversationDto {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  lastMessage: string | null;
}

export interface MessageMeta {
  workflowId?: string;
  simulated?: boolean;
  voice?: boolean;
  live?: boolean;
}

/** z-ai voice catalog (free, built-in, no API key) — JARVIS persona names kept for the UI. */
export const TTS_VOICES = [
  { id: "jam", label: "Orion", description: "Confident British male" },
  { id: "kazi", label: "Helios", description: "Warm male" },
  { id: "tongtong", label: "Asteria", description: "Clear female" },
  { id: "chuichui", label: "Thalia", description: "Expressive female" },
] as const;

export type TtsVoiceId = (typeof TTS_VOICES)[number]["id"];

export const DEFAULT_TTS_VOICE: TtsVoiceId = "jam";

export function isSupportedTtsVoice(voice: string | undefined | null): voice is TtsVoiceId {
  return !!voice && TTS_VOICES.some((v) => v.id === voice);
}

export interface MessageDto {
  id: string;
  role: "user" | "assistant";
  content: string;
  meta: MessageMeta | null;
  createdAt: string;
}

export type MemoryCategory = "fact" | "preference" | "contact" | "procedure";

export interface MemoryDto {
  id: string;
  category: MemoryCategory;
  content: string;
  importance: number;
  source: "manual" | "auto";
  createdAt: string;
  updatedAt: string;
}

export type IntegrationProvider = "gmail" | "gcalendar" | "gdrive" | "whatsapp";
export type IntegrationStatus = "disconnected" | "awaiting_configuration" | "connected";
export type IntegrationMode = "simulation" | "live";

export interface IntegrationDto {
  provider: IntegrationProvider;
  name: string;
  category: string;
  description: string;
  capabilities: string[];
  scopes: string[];
  status: IntegrationStatus;
  mode: IntegrationMode;
  accountLabel: string | null;
  connectedAt: string | null;
}

export type WorkflowStatus =
  | "planned"
  | "awaiting_approval"
  | "running"
  | "completed"
  | "failed"
  | "blocked"
  | "cancelled";

export type StepStatus =
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "awaiting_integration"
  | "skipped";

export type StepActionType = "analyze" | "retrieve" | "draft" | "confirm" | "execute" | "report";

export interface WorkflowStepDto {
  id: string;
  order: number;
  name: string;
  description: string;
  actionType: StepActionType;
  requiresIntegration: string | null;
  status: StepStatus;
  output: Record<string, unknown> | null;
  error: string | null;
  startedAt: string | null;
  completedAt: string | null;
}

export interface WorkflowDto {
  id: string;
  title: string;
  instruction: string;
  status: WorkflowStatus;
  mode: IntegrationMode;
  progress: number;
  currentStep: number;
  conversationId: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  steps: WorkflowStepDto[];
}

export interface ApprovalDto {
  id: string;
  workflowId: string;
  workflowTitle: string;
  type: "READ" | "DRAFT" | "EXECUTE";
  title: string;
  description: string;
  payload: Record<string, unknown> | null;
  status: "pending" | "approved" | "rejected";
  createdAt: string;
}

export interface ActivityDto {
  id: string;
  type: string;
  message: string;
  createdAt: string;
}

// Server-sent events emitted by the streaming chat route (newline-delimited JSON).
export type ChatStreamEvent =
  | { type: "meta"; conversationId: string; title: string; userMessageId: string }
  | { type: "delta"; text: string }
  | { type: "workflow"; workflow: WorkflowDto }
  | { type: "done"; assistantMessageId: string; workflowStarted: boolean }
  | { type: "error"; error: string };
