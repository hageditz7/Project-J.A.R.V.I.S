import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { AuthError, requireUser } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import type { MemoryCategory, MemoryDto } from "@/lib/types";

type MemoryRow = {
  id: string;
  category: string;
  content: string;
  importance: number;
  source: string;
  createdAt: Date;
  updatedAt: Date;
};

function toMemoryDto(m: MemoryRow): MemoryDto {
  return {
    id: m.id,
    category: toMemoryCategory(m.category),
    content: m.content,
    importance: m.importance,
    source: m.source === "auto" ? "auto" : "manual",
    createdAt: m.createdAt.toISOString(),
    updatedAt: m.updatedAt.toISOString(),
  };
}

function toMemoryCategory(value: string): MemoryCategory {
  if (
    value === "fact" ||
    value === "preference" ||
    value === "contact" ||
    value === "procedure"
  ) {
    return value;
  }
  return "fact";
}

const patchSchema = z.object({
  content: z
    .string()
    .trim()
    .min(1, "Memory content cannot be empty")
    .max(500, "Memory content must be 500 characters or fewer")
    .optional(),
  category: z.enum(["fact", "preference", "contact", "procedure"]).optional(),
  importance: z
    .number()
    .int("Importance must be a whole number between 1 and 5")
    .min(1, "Importance must be between 1 and 5")
    .max(5, "Importance must be between 1 and 5")
    .optional(),
});

type RouteContext = { params: Promise<{ id: string }> };

/** Update an existing memory entry. */
export async function PATCH(req: Request, { params }: RouteContext) {
  try {
    const user = await requireUser();
    const { id } = await params;

    const memory = await db.memory.findFirst({ where: { id, userId: user.id } });
    if (!memory) {
      return NextResponse.json({ error: "Memory not found" }, { status: 404 });
    }

    const body: unknown = await req.json().catch(() => null);
    const result = patchSchema.safeParse(body);
    if (!result.success) {
      return NextResponse.json(
        { error: result.error.issues[0]?.message ?? "Invalid request" },
        { status: 400 },
      );
    }

    const data: { content?: string; category?: string; importance?: number } = {};
    if (result.data.content !== undefined) data.content = result.data.content;
    if (result.data.category !== undefined) data.category = result.data.category;
    if (result.data.importance !== undefined) data.importance = result.data.importance;

    if (Object.keys(data).length === 0) {
      return NextResponse.json(
        { error: "Provide at least one field to update" },
        { status: 400 },
      );
    }

    const updated = await db.memory.update({
      where: { id: memory.id },
      data,
    });

    return NextResponse.json({ memory: toMemoryDto(updated) });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[memory/update]", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/** Remove a memory entry. */
export async function DELETE(_req: Request, { params }: RouteContext) {
  try {
    const user = await requireUser();
    const { id } = await params;

    const memory = await db.memory.findFirst({ where: { id, userId: user.id } });
    if (!memory) {
      return NextResponse.json({ error: "Memory not found" }, { status: 404 });
    }

    await db.memory.delete({ where: { id: memory.id } });
    await logActivity(
      user.id,
      "memory",
      `Memory removed: ${memory.content.slice(0, 60)}`,
    );

    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[memory/delete]", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
