import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { ensurePreferences, hashPassword, setSessionCookie } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import type { SessionUserDto } from "@/lib/types";

const registerSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Please provide a valid email address"),
  password: z.string().min(8, "Password must be at least 8 characters"),
  name: z
    .string()
    .trim()
    .min(1, "Name is required")
    .max(60, "Name must be 60 characters or fewer"),
});

export async function POST(req: Request) {
  try {
    const body: unknown = await req.json().catch(() => null);
    const result = registerSchema.safeParse(body);
    if (!result.success) {
      return NextResponse.json(
        { error: result.error.issues[0]?.message ?? "Invalid request" },
        { status: 400 },
      );
    }

    const { email, password, name } = result.data;

    const existing = await db.user.findUnique({ where: { email } });
    if (existing) {
      return NextResponse.json(
        { error: "An account with this email already exists" },
        { status: 409 },
      );
    }

    const passwordHash = await hashPassword(password);
    const user = await db.user.create({
      data: { email, passwordHash, name },
    });
    await ensurePreferences(user.id);
    await setSessionCookie(user.id);
    await logActivity(user.id, "auth", "Account initialized");

    const dto: SessionUserDto = {
      id: user.id,
      email: user.email,
      name: user.name,
      createdAt: user.createdAt.toISOString(),
    };
    return NextResponse.json({ user: dto }, { status: 201 });
  } catch (error) {
    // Unique-constraint race on concurrent registrations with the same email.
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return NextResponse.json(
        { error: "An account with this email already exists" },
        { status: 409 },
      );
    }
    console.error("[auth/register]", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
