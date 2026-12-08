import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { ensurePreferences, getSessionUser } from "@/lib/auth";
import { logActivity } from "@/lib/activity";

const registerSchema = z.object({
  email: z.string().trim().toLowerCase().email("Please provide a valid email address"),
  password: z.string().min(8, "Password must be at least 8 characters"),
  name: z.string().trim().min(1, "Name is required").max(60, "Name must be 60 characters or fewer"),
});

export async function POST(req: Request) {
  try {
    const parsed = registerSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid request" },
        { status: 400 },
      );
    }

    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.signUp({
      email: parsed.data.email,
      password: parsed.data.password,
      options: { data: { name: parsed.data.name } },
    });

    if (error) {
      const duplicate = /already registered|already exists/i.test(error.message);
      return NextResponse.json(
        { error: duplicate ? "An account with this email already exists" : error.message },
        { status: duplicate ? 409 : 400 },
      );
    }

    // When email confirmation is enabled, Supabase intentionally returns no
    // session until the user verifies the address.
    if (!data.session) {
      return NextResponse.json({ needsEmailConfirmation: true }, { status: 201 });
    }

    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Account created, but the JARVIS profile could not be loaded." }, { status: 500 });
    }
    await ensurePreferences(user.id);
    await logActivity(user.id, "auth", "Account initialized");
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (error) {
    console.error("[auth/register]", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Internal server error" },
      { status: 500 },
    );
  }
}
