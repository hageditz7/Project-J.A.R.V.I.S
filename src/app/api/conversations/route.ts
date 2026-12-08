import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { AuthError, requireUser } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import type { ConversationDto } from "@/lib/types";

const LIST_LIMIT = 60;
const LAST_MESSAGE_MAX_CHARS = 140;

const createSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Title cannot be empty")
    .max(120, "Title must be 120 characters or fewer")
    .optional(),
});

/** Conversations list, newest activity first. */
export async function GET() {
  try {
    const user = await requireUser();

    const conversations = await db.conversation.findMany({
      where: { userId: user.id },
      orderBy: { updatedAt: "desc" },
      take: LIST_LIMIT,
      include: {
        _count: { select: { messages: true } },
        messages: {
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { content: true },
        },
      },
    });

    const dtos: ConversationDto[] = conversations.map((c) => ({
      id: c.id,
      title: c.title,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
      messageCount: c._count.messages,
      lastMessage: c.messages[0]
        ? c.messages[0].content.slice(0, LAST_MESSAGE_MAX_CHARS)
        : null,
    }));

    return NextResponse.json({ conversations: dtos });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[conversations/list]", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/** Start a new conversation session. */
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

    const conversation = await db.conversation.create({
      data: {
        userId: user.id,
        title: result.data.title ?? "New Session",
      },
    });

    await logActivity(user.id, "chat", "New conversation session started");

    const dto: ConversationDto = {
      id: conversation.id,
      title: conversation.title,
      createdAt: conversation.createdAt.toISOString(),
      updatedAt: conversation.updatedAt.toISOString(),
      messageCount: 0,
      lastMessage: null,
    };

    return NextResponse.json({ conversation: dto });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[conversations/create]", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
