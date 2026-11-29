import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { AuthError, requireUser } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import type { ConversationDto, MessageDto, MessageMeta } from "@/lib/types";

const LAST_MESSAGE_MAX_CHARS = 140;

const patchSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Title cannot be empty")
    .max(120, "Title must be 120 characters or fewer"),
});

type RouteContext = { params: Promise<{ id: string }> };

/** Parse the stored JSON meta column into a typed MessageMeta (or null). */
function parseMessageMeta(raw: string | null): MessageMeta | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    const record = parsed as Record<string, unknown>;
    const meta: MessageMeta = {};
    if (typeof record.workflowId === "string") meta.workflowId = record.workflowId;
    if (typeof record.simulated === "boolean") meta.simulated = record.simulated;
    if (typeof record.voice === "boolean") meta.voice = record.voice;
    return meta;
  } catch {
    return null;
  }
}

/** Conversation detail with full message history (oldest first). */
export async function GET(_req: Request, { params }: RouteContext) {
  try {
    const user = await requireUser();
    const { id } = await params;

    const conversation = await db.conversation.findFirst({
      where: { id, userId: user.id },
      include: { _count: { select: { messages: true } } },
    });
    if (!conversation) {
      return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
    }

    const messages = await db.message.findMany({
      where: { conversationId: conversation.id },
      orderBy: { createdAt: "asc" },
    });

    const conversationDto: ConversationDto = {
      id: conversation.id,
      title: conversation.title,
      createdAt: conversation.createdAt.toISOString(),
      updatedAt: conversation.updatedAt.toISOString(),
      messageCount: conversation._count.messages,
      lastMessage:
        messages.length > 0
          ? messages[messages.length - 1].content.slice(0, LAST_MESSAGE_MAX_CHARS)
          : null,
    };

    const messageDtos: MessageDto[] = messages.map((m) => ({
      id: m.id,
      role: m.role === "assistant" ? "assistant" : "user",
      content: m.content,
      meta: parseMessageMeta(m.meta),
      createdAt: m.createdAt.toISOString(),
    }));

    return NextResponse.json({ conversation: conversationDto, messages: messageDtos });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[conversations/detail]", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/** Rename a conversation. */
export async function PATCH(req: Request, { params }: RouteContext) {
  try {
    const user = await requireUser();
    const { id } = await params;

    const conversation = await db.conversation.findFirst({
      where: { id, userId: user.id },
    });
    if (!conversation) {
      return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
    }

    const body: unknown = await req.json().catch(() => null);
    const result = patchSchema.safeParse(body);
    if (!result.success) {
      return NextResponse.json(
        { error: result.error.issues[0]?.message ?? "Invalid request" },
        { status: 400 },
      );
    }

    const updated = await db.conversation.update({
      where: { id: conversation.id },
      data: { title: result.data.title },
      include: {
        _count: { select: { messages: true } },
        messages: {
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { content: true },
        },
      },
    });

    const dto: ConversationDto = {
      id: updated.id,
      title: updated.title,
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
      messageCount: updated._count.messages,
      lastMessage: updated.messages[0]
        ? updated.messages[0].content.slice(0, LAST_MESSAGE_MAX_CHARS)
        : null,
    };

    return NextResponse.json({ conversation: dto });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[conversations/rename]", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/** Delete a conversation (messages cascade). */
export async function DELETE(_req: Request, { params }: RouteContext) {
  try {
    const user = await requireUser();
    const { id } = await params;

    const conversation = await db.conversation.findFirst({
      where: { id, userId: user.id },
    });
    if (!conversation) {
      return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
    }

    await db.conversation.delete({ where: { id: conversation.id } });
    await logActivity(
      user.id,
      "chat",
      `Conversation deleted: ${conversation.title.slice(0, 60)}`,
    );

    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[conversations/delete]", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
