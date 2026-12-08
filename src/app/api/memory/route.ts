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

const createSchema = z.object({
  content: z
    .string()
    .trim()
    .min(1, "Memory content is required")
    .max(500, "Memory content must be 500 characters or fewer"),
  category: z.enum(["fact", "preference", "contact", "procedure"]).default("fact"),
  importance: z
    .number()
    .int("Importance must be a whole number between 1 and 5")
    .min(1, "Importance must be between 1 and 5")
    .max(5, "Importance must be between 1 and 5")
    .default(3),
});

/** Long-term memory store, most important first. */
export async function GET() {
  try {
    const user = await requireUser();

    const memories = await db.memory.findMany({
      where: { userId: user.id },
      orderBy: [{ importance: "desc" }, { updatedAt: "desc" }],
    });

    return NextResponse.json({ memories: memories.map(toMemoryDto) });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[memory/list]", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/** Record a new memory (manual entries only via this route). */
export async function POST(req: Request) {
  try {
    const user = await requireUser();

    const body: unknown = await req.json().catch(() => null);
    const result = createSchema.safeParse(body);
    if (!result.success) {
      return NextResponse.json(
        { error: result.error.issues[0]?.message ?? "Invalid request" },
        { status: 400 },
      );
    }

    const memory = await db.memory.create({
      data: {
        userId: user.id,
        content: result.data.content,
        category: result.data.category,
        importance: result.data.importance,
        source: "manual",
      },
    });

    await logActivity(
      user.id,
      "memory",
      `Memory recorded: ${result.data.content.slice(0, 60)}`,
    );

    return NextResponse.json({ memory: toMemoryDto(memory) });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[memory/create]", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
