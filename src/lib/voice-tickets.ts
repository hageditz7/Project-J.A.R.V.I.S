// Short-lived one-time tickets that let the authenticated browser open a
// WebSocket on the voice mini-service (Deepgram STT/TTS proxy) without ever
// exposing the Deepgram key or the session cookie to that service's clients.
//
// Flow:
//   1. Browser (with JARVIS session cookie) POST /api/voice/ticket → { ticket }
//   2. Browser opens ws://…/?XTransformPort=3031&ticket=…
//   3. Mini-service calls GET /api/voice/verify?ticket=… on localhost:3000
//   4. Ticket is single-use and expires after 60 seconds.

const TICKET_TTL_MS = 60_000;

interface TicketEntry {
  userId: string;
  expiresAt: number;
}

// Module-scope store — in dev this resets on reload, which is fine because
// tickets live for seconds. Do not persist: they are ephemeral by design.
const globalTickets = globalThis as unknown as { __jarvisVoiceTickets?: Map<string, TicketEntry> };
const tickets: Map<string, TicketEntry> = (globalTickets.__jarvisVoiceTickets ??= new Map());

export function issueVoiceTicket(userId: string): string {
  // opportunistic cleanup
  const now = Date.now();
  for (const [k, v] of tickets) {
    if (v.expiresAt < now) tickets.delete(k);
  }
  const ticket = crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "");
  tickets.set(ticket, { userId, expiresAt: now + TICKET_TTL_MS });
  return ticket;
}

/** Validates and consumes a ticket. Returns the userId or null. */
export function consumeVoiceTicket(ticket: string): string | null {
  const entry = tickets.get(ticket);
  if (!entry) return null;
  tickets.delete(ticket); // single use
  if (entry.expiresAt < Date.now()) return null;
  return entry.userId;
}
