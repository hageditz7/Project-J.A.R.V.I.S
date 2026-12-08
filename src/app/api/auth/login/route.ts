import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { setSessionCookie, verifyPassword } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import type { SessionUserDto } from "@/lib/types";

const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Please provide a valid email address"),
  password: z.string().min(1, "Password is required"),
});

export async function POST(req: Request) {
  try {
    const body: unknown = await req.json().catch(() => null);
    const result = loginSchema.safeParse(body);
    if (!result.success) {
      return NextResponse.json(
        { error: result.error.issues[0]?.message ?? "Invalid request" },
        { status: 400 },
      );
    }

    const { email, password } = result.data;

    const user = await db.user.findUnique({ where: { email } });
    const passwordValid =
      user !== null && (await verifyPassword(password, user.passwordHash));
    if (!user || !passwordValid) {
      return NextResponse.json({ error: "Invalid email or password" }, { status: 401 });
    }

    await setSessionCookie(user.id);
    await logActivity(user.id, "auth", "Session opened");

    const dto: SessionUserDto = {
      id: user.id,
      email: user.email,
      name: user.name,
      createdAt: user.createdAt.toISOString(),
    };
    return NextResponse.json({ user: dto });
  } catch (error) {
    console.error("[auth/login]", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
