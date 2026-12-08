import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { AuthError, hashPassword, requireUser, verifyPassword } from "@/lib/auth";
import { logActivity } from "@/lib/activity";

const passwordSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required"),
  newPassword: z.string().min(8, "New password must be at least 8 characters"),
});

/** Rotate the account password (requires the current one). */
export async function POST(req: Request) {
  try {
    const user = await requireUser();

    const body: unknown = await req.json().catch(() => null);
    const result = passwordSchema.safeParse(body);
    if (!result.success) {
      return NextResponse.json(
        { error: result.error.issues[0]?.message ?? "Invalid request" },
        { status: 400 },
      );
    }

    const { currentPassword, newPassword } = result.data;

    const valid = await verifyPassword(currentPassword, user.passwordHash);
    if (!valid) {
      return NextResponse.json(
        { error: "Current password is incorrect" },
        { status: 401 },
      );
    }

    const passwordHash = await hashPassword(newPassword);
    await db.user.update({
      where: { id: user.id },
      data: { passwordHash },
    });

    await logActivity(user.id, "security", "Password credential rotated");

    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[settings/password]", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
