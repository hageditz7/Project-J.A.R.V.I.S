import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { AuthError, requireUser } from "@/lib/auth";
import type { ActivityDto } from "@/lib/types";

// Query params arrive as strings; coerce before validating the 1..100 range.
const limitSchema = z
  .coerce.number()
  .int("limit must be a whole number between 1 and 100")
  .min(1, "limit must be between 1 and 100")
  .max(100, "limit must be between 1 and 100")
  .default(25);

/** System activity feed for the current user, newest first. */
export async function GET(req: Request) {
  try {
    const user = await requireUser();

    const url = new URL(req.url);
    const limitResult = limitSchema.safeParse(
      url.searchParams.get("limit") ?? undefined,
    );
    if (!limitResult.success) {
      return NextResponse.json(
        { error: limitResult.error.issues[0]?.message ?? "Invalid request" },
        { status: 400 },
      );
    }

    const activities = await db.activity.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
      take: limitResult.data,
    });

    const dtos: ActivityDto[] = activities.map((a) => ({
      id: a.id,
      type: a.type,
      message: a.message,
      createdAt: a.createdAt.toISOString(),
    }));

    return NextResponse.json({ activities: dtos });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[activity/list]", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
