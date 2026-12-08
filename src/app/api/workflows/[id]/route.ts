import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AuthError, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { logActivity } from "@/lib/activity";
import {
  cancelWorkflow,
  rejectWorkflow,
  resumeAfterApproval,
  retryWorkflow,
  toWorkflowDto,
} from "@/lib/workflow-engine";

export const dynamic = "force-dynamic";

const actionSchema = z.object({
  action: z.enum(["approve", "reject", "retry", "cancel"]),
});

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const workflow = await db.workflow.findFirst({
      where: { id, userId: user.id },
      include: { steps: { orderBy: { order: "asc" } } },
    });
    if (!workflow) {
      return NextResponse.json({ error: "Workflow not found" }, { status: 404 });
    }
    return NextResponse.json({ workflow: toWorkflowDto(workflow) });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[workflows] detail failed:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const workflow = await db.workflow.findFirst({
      where: { id, userId: user.id },
      include: { steps: { orderBy: { order: "asc" } } },
    });
    if (!workflow) {
      return NextResponse.json({ error: "Workflow not found" }, { status: 404 });
    }

    const parsed = actionSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid action" }, { status: 400 });
    }
    const { action } = parsed.data;

    switch (action) {
      case "approve": {
        if (workflow.status !== "awaiting_approval") {
          return NextResponse.json(
            { error: "This workflow is not awaiting approval" },
            { status: 400 }
          );
        }
        await db.approval.updateMany({
          where: { workflowId: workflow.id, status: "pending" },
          data: { status: "approved", decidedAt: new Date() },
        });
        await logActivity(user.id, "workflow", `Approved: ${workflow.title}`, {
          workflowId: workflow.id,
        });
        await resumeAfterApproval(workflow.id);
        break;
      }
      case "reject": {
        if (workflow.status !== "awaiting_approval") {
          return NextResponse.json(
            { error: "This workflow is not awaiting approval" },
            { status: 400 }
          );
        }
        await rejectWorkflow(workflow.id);
        break;
      }
      case "retry": {
        if (!["failed", "blocked", "cancelled"].includes(workflow.status)) {
          return NextResponse.json(
            { error: "Only failed, blocked or cancelled workflows can be retried" },
            { status: 400 }
          );
        }
        await retryWorkflow(workflow.id);
        break;
      }
      case "cancel": {
        if (["completed", "cancelled"].includes(workflow.status)) {
          return NextResponse.json({ error: "Workflow already finished" }, { status: 400 });
        }
        await cancelWorkflow(workflow.id);
        break;
      }
    }

    // give the executor a beat to advance state
    await new Promise((r) => setTimeout(r, 250));
    const updated = await db.workflow.findUnique({
      where: { id: workflow.id },
      include: { steps: { orderBy: { order: "asc" } } },
    });
    return NextResponse.json({ workflow: updated ? toWorkflowDto(updated) : null });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[workflows] action failed:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
