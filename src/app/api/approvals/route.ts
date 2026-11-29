import { NextResponse } from "next/server";
import { AuthError, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { ApprovalDto } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requireUser();
    const approvals = await db.approval.findMany({
      where: { userId: user.id, status: "pending" },
      orderBy: { createdAt: "asc" },
      take: 20,
      include: { workflow: { select: { title: true } } },
    });

    const dtos: ApprovalDto[] = approvals.map((a) => {
      let payload: Record<string, unknown> | null = null;
      try {
        payload = a.payload ? (JSON.parse(a.payload) as Record<string, unknown>) : null;
      } catch {
        payload = null;
      }
      return {
        id: a.id,
        workflowId: a.workflowId,
        workflowTitle: a.workflow.title,
        type: a.type as ApprovalDto["type"],
        title: a.title,
        description: a.description,
        payload,
        status: a.status as ApprovalDto["status"],
        createdAt: a.createdAt.toISOString(),
      };
    });

    return NextResponse.json({ approvals: dtos });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[approvals] list failed:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
