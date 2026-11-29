import { NextResponse } from "next/server";
import { clearSessionCookie, getSessionUser } from "@/lib/auth";
import { logActivity } from "@/lib/activity";

export async function POST() {
  try {
    const user = await getSessionUser();
    await clearSessionCookie();
    if (user) {
      await logActivity(user.id, "auth", "Session closed");
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[auth/logout]", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
