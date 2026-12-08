import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AuthError, ensurePreferences, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { logActivity } from "@/lib/activity";
import {
  buildSystemPrompt,
  classifyIntent,
  planWorkflow,
  streamChat,
  type LLMMessage,
} from "@/lib/jarvis-brain";
import { startWorkflow, toWorkflowDto } from "@/lib/workflow-engine";
import type { ChatStreamEvent } from "@/lib/types";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  conversationId: z.string().cuid().optional().nullable(),
  message: z.string().min(1).max(4000),
  voice: z.boolean().optional(),
});

function sseLine(event: ChatStreamEvent): string {
  return JSON.stringify(event) + "\n";
}

function deriveTitle(message: string): string {
  const clean = message.replace(/\s+/g, " ").trim();
  return clean.length > 48 ? clean.slice(0, 45).trimEnd() + "…" : clean || "New Session";
}

export async function POST(req: NextRequest) {
  let userId: string;
  try {
    const user = await requireUser();
    userId = user.id;
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[chat] auth failure:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }

  const parsedBody = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsedBody.success) {
    return NextResponse.json(
      { error: parsedBody.error.issues[0]?.message ?? "Invalid request" },
      { status: 400 }
    );
  }
  const { message, voice } = parsedBody.data;
  const conversationIdIn = parsedBody.data.conversationId ?? null;

  // ---- load context ----
  const [user, conversation] = await Promise.all([
    db.user.findUnique({ where: { id: userId }, include: { preferences: true } }),
    conversationIdIn
      ? db.conversation.findFirst({ where: { id: conversationIdIn, userId } })
      : null,
  ]);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const preferences = await ensurePreferences(userId);

  const conversationRecord =
    conversation ??
    (await db.conversation.create({
      data: { userId, title: deriveTitle(message) },
    }));

  const userMessage = await db.message.create({
    data: {
      conversationId: conversationRecord.id,
      role: "user",
      content: message,
      meta: voice ? JSON.stringify({ voice: true }) : null,
    },
  });

  const [historyRows, memories, integrations] = await Promise.all([
    db.message.findMany({
      where: { conversationId: conversationRecord.id },
      orderBy: { createdAt: "asc" },
      take: 16,
    }),
    db.memory.findMany({
      where: { userId },
      orderBy: [{ importance: "desc" }, { updatedAt: "desc" }],
      take: 15,
    }),
    db.integration.findMany({ where: { userId } }),
  ]);

  const systemPrompt = await buildSystemPrompt({ user, preferences, memories, integrations });

  const history: LLMMessage[] = historyRows.map((m) => ({
    role: m.role === "user" ? "user" : "assistant",
    content: m.content,
  }));

  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: ChatStreamEvent) => {
        controller.enqueue(encoder.encode(sseLine(event)));
      };

      let assistantText = "";
      let workflowId: string | null = null;

      try {
        send({
          type: "meta",
          conversationId: conversationRecord.id,
          title: conversationRecord.title,
          userMessageId: userMessage.id,
        });

        const intent = await classifyIntent(message);

        let llmMessages: LLMMessage[];

        if (intent === "workflow") {
          // ---- plan the workflow ----
          const plan = await planWorkflow(message, integrations, preferences.simulationMode);
          const workflow = await db.workflow.create({
            data: {
              userId,
              conversationId: conversationRecord.id,
              title: plan.title,
              instruction: message,
              status: "planned",
              mode: preferences.simulationMode ? "simulation" : "live",
              steps: {
                create: plan.steps.map((s, index) => ({
                  order: index,
                  name: s.name,
                  description: s.description,
                  actionType: s.actionType,
                  requiresIntegration: s.requiresIntegration,
                })),
              },
            },
            include: { steps: { orderBy: { order: "asc" } } },
          });
          workflowId = workflow.id;
          send({ type: "workflow", workflow: toWorkflowDto(workflow) });
          await logActivity(userId, "workflow", `Workflow planned: ${workflow.title}`, {
            workflowId,
          });

          const stepList = plan.steps
            .map((s, i) => `${i + 1}. ${s.name}${s.requiresIntegration ? ` [${s.requiresIntegration}]` : ""}`)
            .join("\n");

          llmMessages = [
            { role: "system", content: systemPrompt },
            ...history.slice(0, -1),
            {
              role: "user",
              content: `The user asked: "${message}"\n\nI have prepared the following workflow plan:\n${stepList}\n\nBriefly confirm to the user what I am about to do (2-4 sentences): state the plan naturally, mention that I will pause for their approval before any external action${
                preferences.simulationMode
                  ? ", and that this run is in SIMULATION mode (results will be simulated, no real external systems contacted)"
                  : ""
              }. Do not ask them to reply with anything — the approval prompt appears automatically. Do not execute anything yet.`,
            },
          ];

          // kick off the executor (runs until the approval gate)
          startWorkflow(workflow.id);
        } else {
          llmMessages = [{ role: "system", content: systemPrompt }, ...history];
        }

        // ---- stream the reply ----
        assistantText = await streamChat(llmMessages, (delta) => {
          send({ type: "delta", text: delta });
        });

        if (!assistantText.trim()) {
          assistantText =
            "My apologies — the neural link returned an empty response. Please rephrase and try again.";
          send({ type: "delta", text: assistantText });
        }
      } catch (error) {
        console.error("[chat] streaming failed:", error);
        send({
          type: "error",
          error: "The neural link encountered a disruption. Please try again.",
        });
      } finally {
        try {
          const assistantMessage = await db.message.create({
            data: {
              conversationId: conversationRecord.id,
              role: "assistant",
              content: assistantText || "…",
              meta: workflowId ? JSON.stringify({ workflowId }) : null,
            },
          });
          await db.conversation.update({
            where: { id: conversationRecord.id },
            data: { updatedAt: new Date() },
          });
          if (assistantText) {
            await logActivity(userId, "chat", `Exchange in "${conversationRecord.title}"`);
          }
          send({
            type: "done",
            assistantMessageId: assistantMessage.id,
            workflowStarted: workflowId !== null,
          });
        } catch (error) {
          console.error("[chat] persist failed:", error);
          try {
            send({ type: "done", assistantMessageId: "", workflowStarted: workflowId !== null });
          } catch {
            // controller may be closed
          }
        }
        controller.close();
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
