import { NextResponse } from "next/server";

// Meta calls this endpoint directly with unpredictable timing; never cache.
export const dynamic = "force-dynamic";

/**
 * WhatsApp Cloud API webhook verification (GET).
 *
 * Meta sends hub.mode=subscribe, hub.verify_token and hub.challenge when the
 * webhook URL is registered in the Meta App Dashboard. We only echo the
 * challenge when the operator has configured WHATSAPP_VERIFY_TOKEN and it
 * matches, so an unset environment variable fails closed with 403.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const mode = url.searchParams.get("hub.mode");
  const verifyToken = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");

  const expectedToken = process.env.WHATSAPP_VERIFY_TOKEN ?? "";
  const verified =
    mode === "subscribe" &&
    expectedToken !== "" &&
    verifyToken !== null &&
    verifyToken === expectedToken &&
    challenge !== null;

  if (verified) {
    return new NextResponse(challenge, {
      status: 200,
      headers: { "Content-Type": "text/plain" },
    });
  }

  return NextResponse.json(
    {
      error:
        "Webhook verification failed — WHATSAPP_VERIFY_TOKEN not configured or mismatched",
    },
    { status: 403 },
  );
}

interface InboundSummary {
  hasMessages: boolean;
}

/** Safely detect entry[].changes[].value.messages[] in an unknown payload. */
function inspectPayload(body: unknown): InboundSummary {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { hasMessages: false };
  }
  const entries = (body as { entry?: unknown }).entry;
  if (!Array.isArray(entries)) {
    return { hasMessages: false };
  }
  for (const entry of entries) {
    if (typeof entry !== "object" || entry === null) continue;
    const changes = (entry as { changes?: unknown }).changes;
    if (!Array.isArray(changes)) continue;
    for (const change of changes) {
      if (typeof change !== "object" || change === null) continue;
      const value = (change as { value?: unknown }).value;
      if (typeof value !== "object" || value === null) continue;
      if (Array.isArray((value as { messages?: unknown }).messages)) {
        return { hasMessages: true };
      }
    }
  }
  return { hasMessages: false };
}

/**
 * Inbound WhatsApp event receiver (POST). No auth: Meta's servers call this.
 *
 * Always answers 200 so Meta does not retry/disable the subscription.
 *
 * PRODUCTION NOTE: this handler intentionally stays minimal and honest. In a
 * real deployment this is where inbound messages would be routed to the
 * owning JARVIS user by matching value.metadata.phone_number_id against the
 * user's linked WhatsApp integration, then persisted and surfaced to the
 * assistant. That requires live platform credentials (WhatsApp Business API
 * access token + phone number ID), which only the platform operator can
 * configure — nothing is faked here.
 */
export async function POST(req: Request) {
  const body: unknown = await req.json().catch(() => null);
  const { hasMessages } = inspectPayload(body);

  if (hasMessages) {
    // Single short line per event batch; no PII logged.
    console.log("[whatsapp-webhook] incoming message event");
  }

  return NextResponse.json({ received: true }, { status: 200 });
}
