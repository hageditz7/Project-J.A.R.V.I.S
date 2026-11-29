import type { IntegrationProvider } from "./types";

export interface IntegrationProviderMeta {
  provider: IntegrationProvider;
  name: string;
  category: "google" | "meta" | "planned";
  description: string;
  capabilities: string[];
  /** OAuth scopes that a real live connection would request (displayed in UI). */
  scopes: string[];
  icon: string; // lucide-react icon name reference used by the frontend registry
  liveReady: boolean; // whether the platform has live API plumbing prepared
}

export const INTEGRATION_PROVIDERS: IntegrationProviderMeta[] = [
  {
    provider: "gmail",
    name: "Gmail",
    category: "google",
    description:
      "Read, search and summarize authorized mail. Draft replies, send after explicit approval, apply labels.",
    capabilities: ["Read & search mail", "Summarize threads", "Draft replies", "Send with approval", "Apply labels"],
    scopes: [
      "https://www.googleapis.com/auth/gmail.readonly",
      "https://www.googleapis.com/auth/gmail.send",
      "https://www.googleapis.com/auth/gmail.labels",
    ],
    icon: "mail",
    liveReady: false,
  },
  {
    provider: "gcalendar",
    name: "Google Calendar",
    category: "google",
    description:
      "Read events, check availability, create, update and cancel meetings with confirmation, detect conflicts.",
    capabilities: ["Read events", "Check availability", "Create & update events", "Cancel with confirmation", "Conflict detection"],
    scopes: [
      "https://www.googleapis.com/auth/calendar.events",
      "https://www.googleapis.com/auth/calendar.readonly",
    ],
    icon: "calendar",
    liveReady: false,
  },
  {
    provider: "gdrive",
    name: "Google Drive",
    category: "google",
    description:
      "Search files, read authorized documents, upload and organize, prepare document summaries.",
    capabilities: ["Search files", "Read documents", "Upload files", "Organize folders", "Summarize documents"],
    scopes: [
      "https://www.googleapis.com/auth/drive.readonly",
      "https://www.googleapis.com/auth/drive.file",
    ],
    icon: "hard-drive",
    liveReady: false,
  },
  {
    provider: "whatsapp",
    name: "WhatsApp Business",
    category: "meta",
    description:
      "Official WhatsApp Cloud API. Send approved messages and templates, receive via webhook, track delivery.",
    capabilities: ["Send messages", "Approved templates", "Receive via webhook", "Delivery status", "History"],
    scopes: ["whatsapp-business-cloud-api"],
    icon: "message-circle",
    liveReady: false,
  },
];

/** Future integrations surfaced in the UI as roadmap items. */
export const PLANNED_INTEGRATIONS = [
  { name: "Microsoft Outlook", icon: "mail" },
  { name: "Microsoft Teams", icon: "users" },
  { name: "Slack", icon: "hash" },
  { name: "Telegram", icon: "send" },
  { name: "Notion", icon: "notebook" },
  { name: "Trello", icon: "trello" },
  { name: "CRM Systems", icon: "contact" },
] as const;

export function getProviderMeta(provider: string): IntegrationProviderMeta | undefined {
  return INTEGRATION_PROVIDERS.find((p) => p.provider === provider);
}
