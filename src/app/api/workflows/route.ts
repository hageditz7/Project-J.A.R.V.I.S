import { NextResponse } from "next/server";
import { AuthError, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { toWorkflowDto } from "@/lib/workflow-engine";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requireUser();
    const workflows = await db.workflow.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
      take: 30,
      include: { steps: true },
    });
    return NextResponse.json({ workflows: workflows.map(toWorkflowDto) });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[workflows] list failed:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
