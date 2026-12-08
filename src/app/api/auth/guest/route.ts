import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { ensurePreferences, hashPassword, setSessionCookie } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import type { SessionUserDto } from "@/lib/types";

/**
 * Creates a lightweight guest session: a real user row (so every feature —
 * chat, workflows, plugins — works unchanged) with a random local identity
 * and an unguessable throwaway password.
 */
export async function POST() {
  try {
    const suffix = Math.random().toString(36).slice(2, 10);
    const passwordHash = await hashPassword(
      // not used for login — just never leave it empty
      `guest-${suffix}-${crypto.randomUUID()}`
    );

    const user = await db.user.create({
      data: {
        email: `guest-${suffix}@jarvis.local`,
        name: "Guest",
        passwordHash,
      },
    });
    await ensurePreferences(user.id);
    await setSessionCookie(user.id);
    await logActivity(user.id, "auth", "Guest session opened");

    const dto: SessionUserDto = {
      id: user.id,
      email: user.email,
      name: user.name,
      createdAt: user.createdAt.toISOString(),
    };
    return NextResponse.json({ user: dto }, { status: 201 });
  } catch (error) {
    console.error("[auth/guest]", error);
    return NextResponse.json({ error: "Could not start guest session" }, { status: 500 });
  }
}
