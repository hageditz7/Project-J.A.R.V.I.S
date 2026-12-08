import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { ensurePreferences, getSessionUser } from "@/lib/auth";
import { logActivity } from "@/lib/activity";

/** Creates a Supabase anonymous user so guest sessions use real Auth tokens. */
export async function POST() {
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.signInAnonymously({
      options: { data: { name: "Guest" } },
    });

    if (error) {
      const message = /anonymous.*disabled|anonymous sign.?ins/i.test(error.message)
        ? "Guest access is disabled in Supabase. Enable Anonymous Sign-Ins under Authentication → Sign In / Providers."
        : error.message;
      return NextResponse.json({ error: message }, { status: 400 });
    }

    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Supabase created a guest session, but the JARVIS profile could not be loaded." }, { status: 500 });
    }

    await ensurePreferences(user.id);
    await logActivity(user.id, "auth", "Guest session opened");

    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (error) {
    console.error("[auth/guest]", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not start guest session" },
      { status: 500 },
    );
  }
}
