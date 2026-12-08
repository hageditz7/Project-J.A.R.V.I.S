import { NextResponse } from "next/server";
import { AuthError, requireUser } from "@/lib/auth";
import { issueVoiceTicket } from "@/lib/voice-tickets";

/**
 * Issue a one-time ticket used to authenticate the browser's WebSocket
 * connection to the voice mini-service (Deepgram streaming proxy).
 */
export async function POST() {
  try {
    const user = await requireUser();
    const ticket = issueVoiceTicket(user.id);
    return NextResponse.json({ ticket, ttlSeconds: 60 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[api/voice/ticket]", error);
    return NextResponse.json({ error: "Ticket service unavailable" }, { status: 500 });
  }
}
