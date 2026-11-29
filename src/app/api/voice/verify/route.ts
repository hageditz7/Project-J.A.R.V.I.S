import { NextResponse } from "next/server";
import { consumeVoiceTicket } from "@/lib/voice-tickets";

/**
 * Server-to-server endpoint: the voice mini-service calls this (on
 * localhost:3000) to validate the one-time ticket presented by a browser
 * WebSocket connection. Tickets are single-use and expire in 60s.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const ticket = url.searchParams.get("ticket") ?? "";
  if (!ticket) {
    return NextResponse.json({ ok: false, error: "Missing ticket" }, { status: 400 });
  }
  const userId = consumeVoiceTicket(ticket);
  if (!userId) {
    return NextResponse.json({ ok: false, error: "Invalid or expired ticket" }, { status: 401 });
  }
  return NextResponse.json({ ok: true, userId });
}
