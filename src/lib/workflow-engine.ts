import { db } from "./db";
import { logActivity } from "./activity";
import { generateStepContent } from "./jarvis-brain";
import { getProviderMeta } from "./integrations-registry";
import type { Workflow, WorkflowStep } from "@prisma/client";
import type { WorkflowDto, WorkflowStepDto } from "./types";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type WorkflowWithSteps = Workflow & { steps: WorkflowStep[] };

function parseJsonSafe(value: string | null | undefined): Record<string, unknown> | null {
  if (!value) return null;
  try {
    return JSON.parse(value) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function toWorkflowDto(wf: WorkflowWithSteps): WorkflowDto {
  const steps: WorkflowStepDto[] = [...wf.steps]
    .sort((a, b) => a.order - b.order)
    .map((s) => ({
      id: s.id,
      order: s.order,
      name: s.name,
      description: s.description,
      actionType: s.actionType as WorkflowStepDto["actionType"],
      requiresIntegration: s.requiresIntegration,
      status: s.status as WorkflowStepDto["status"],
      output: parseJsonSafe(s.output),
      error: s.error,
      startedAt: s.startedAt?.toISOString() ?? null,
      completedAt: s.completedAt?.toISOString() ?? null,
    }));
  return {
    id: wf.id,
    title: wf.title,
    instruction: wf.instruction,
    status: wf.status as WorkflowDto["status"],
    mode: wf.mode as WorkflowDto["mode"],
    progress: wf.progress,
    currentStep: wf.currentStep,
    conversationId: wf.conversationId,
    createdAt: wf.createdAt.toISOString(),
    updatedAt: wf.updatedAt.toISOString(),
    completedAt: wf.completedAt?.toISOString() ?? null,
    steps,
  };
}

/** Fire-and-forget background execution. Survives the HTTP response. */
export function startWorkflow(workflowId: string) {
  void runWorkflow(workflowId).catch((error) =>
    console.error("[workflow] executor crashed:", error)
  );
}

async function loadWorkflow(workflowId: string): Promise<WorkflowWithSteps | null> {
  return db.workflow.findUnique({
    where: { id: workflowId },
    include: { steps: { orderBy: { order: "asc" } } },
  });
}

async function runWorkflow(workflowId: string): Promise<void> {
  // let the initiating HTTP response fly first
  await sleep(450);

  const wf = await loadWorkflow(workflowId);
  if (!wf) return;
  if (["completed", "failed", "cancelled", "blocked", "awaiting_approval"].includes(wf.status)) {
    // awaiting_approval resumes only through the approve endpoint
    if (wf.status !== "awaiting_approval") return;
  }

  await db.workflow.update({ where: { id: workflowId }, data: { status: "running" } });

  const total = wf.steps.length;

  for (let i = wf.currentStep; i < total; i++) {
    const step = wf.steps[i];
    if (step.status === "completed") continue;

    // stop check (user may have cancelled meanwhile)
    const fresh = await db.workflow.findUnique({ where: { id: workflowId }, select: { status: true } });
    if (!fresh || fresh.status === "cancelled") return;

    await db.workflowStep.update({
      where: { id: step.id },
      data: { status: "running", startedAt: new Date(), error: null },
    });

    // ---- approval gate ----
    if (step.actionType === "confirm") {
      const nextStep = wf.steps[i + 1];
      const approvalType = nextStep?.actionType === "execute" ? "EXECUTE" : "DRAFT";
      const existing = await db.approval.findFirst({
        where: { workflowId, status: "pending" },
      });
      if (!existing) {
        await db.approval.create({
          data: {
            userId: wf.userId,
            workflowId,
            type: approvalType,
            title: `Approve: ${nextStep?.name ?? step.name}`,
            description:
              nextStep?.description ??
              "Review the prepared drafts before JARVIS proceeds.",
            payload: JSON.stringify({
              step: step.name,
              nextAction: nextStep?.name ?? "Complete workflow",
              workflowTitle: wf.title,
            }),
          },
        });
        await logActivity(wf.userId, "workflow", `Approval requested: ${wf.title}`, {
          workflowId,
        });
      }
      await db.workflow.update({
        where: { id: workflowId },
        data: { status: "awaiting_approval", currentStep: i },
      });
      return;
    }

    try {
      // visual pacing so the UI reads like a live execution
      await sleep(500 + Math.random() * 650);

      // ---- integration gate for external steps ----
      if (
        (step.actionType === "retrieve" || step.actionType === "execute") &&
        step.requiresIntegration
      ) {
        const integration = await db.integration.findUnique({
          where: { userId_provider: { userId: wf.userId, provider: step.requiresIntegration } },
        });
        const label = getProviderMeta(step.requiresIntegration)?.name ?? step.requiresIntegration;

        if (integration?.status !== "connected") {
          const reason = `${label} is not connected. JARVIS will not pretend this action happened — connect ${label} in the Integrations bay and retry this workflow.`;
          await db.workflowStep.update({
            where: { id: step.id },
            data: {
              status: "awaiting_integration",
              completedAt: new Date(),
              error: `${label} not connected`,
              output: JSON.stringify({ blocked: true, provider: step.requiresIntegration, reason }),
            },
          });
          await db.workflow.update({
            where: { id: workflowId },
            data: { status: "blocked", currentStep: i },
          });
          await logActivity(
            wf.userId,
            "workflow",
            `Workflow blocked: ${label} not connected — ${wf.title}`,
            { workflowId }
          );
          return;
        }

        if (wf.mode === "live") {
          const reason = `Live ${label} credentials are not configured on this deployment. JARVIS executes honestly: nothing was sent to a real external system. Switch to simulation mode or ask the operator to configure live OAuth credentials.`;
          await db.workflowStep.update({
            where: { id: step.id },
            data: {
              status: "awaiting_integration",
              completedAt: new Date(),
              error: `Live ${label} unavailable`,
              output: JSON.stringify({ blocked: true, provider: step.requiresIntegration, reason }),
            },
          });
          await db.workflow.update({
            where: { id: workflowId },
            data: { status: "blocked", currentStep: i },
          });
          await logActivity(
            wf.userId,
            "workflow",
            `Workflow blocked: live ${label} credentials missing — ${wf.title}`,
            { workflowId }
          );
          return;
        }
      }

      // ---- generate step content ----
      const priorOutputs: { name: string; actionType: string; output: unknown }[] = [];
      for (let j = 0; j < i; j++) {
        const s = wf.steps[j];
        if (s.status === "completed") {
          priorOutputs.push({ name: s.name, actionType: s.actionType, output: parseJsonSafe(s.output) });
        }
      }

      const output = await generateStepContent(step.actionType, {
        instruction: wf.instruction,
        workflowTitle: wf.title,
        stepName: step.name,
        stepDescription: step.description,
        provider: step.requiresIntegration,
        priorOutputs,
      });

      await db.workflowStep.update({
        where: { id: step.id },
        data: {
          status: "completed",
          completedAt: new Date(),
          output: JSON.stringify(output),
        },
      });

      const done = i + 1;
      await db.workflow.update({
        where: { id: workflowId },
        data: { currentStep: done, progress: Math.min(100, Math.round((done / total) * 100)) },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Step execution failed";
      console.error(`[workflow] step failed (${step.name}):`, error);
      await db.workflowStep.update({
        where: { id: step.id },
        data: { status: "failed", error: message, completedAt: new Date() },
      });
      await db.workflow.update({ where: { id: workflowId }, data: { status: "failed" } });
      await logActivity(wf.userId, "workflow", `Workflow failed: ${wf.title}`, { workflowId });
      return;
    }
  }

  await db.workflow.update({
    where: { id: workflowId },
    data: { status: "completed", progress: 100, completedAt: new Date() },
  });
  await logActivity(wf.userId, "workflow", `Workflow completed: ${wf.title}`, { workflowId });
}

/** Called by the approve endpoint: completes the confirm step and resumes. */
export async function resumeAfterApproval(workflowId: string): Promise<void> {
  const wf = await loadWorkflow(workflowId);
  if (!wf) return;
  const step = wf.steps[wf.currentStep];
  if (step && step.actionType === "confirm" && step.status !== "completed") {
    await db.workflowStep.update({
      where: { id: step.id },
      data: {
        status: "completed",
        completedAt: new Date(),
        output: JSON.stringify({ approved: true, note: "User approved the prepared action." }),
      },
    });
    await db.workflow.update({
      where: { id: workflowId },
      data: { currentStep: wf.currentStep + 1 },
    });
  }
  startWorkflow(workflowId);
}

/** Reject: mark the pending approval rejected, skip the rest, cancel. */
export async function rejectWorkflow(workflowId: string): Promise<void> {
  const wf = await loadWorkflow(workflowId);
  if (!wf) return;
  await db.approval.updateMany({
    where: { workflowId, status: "pending" },
    data: { status: "rejected", decidedAt: new Date() },
  });
  const stepIds = wf.steps.filter((s) => s.status !== "completed").map((s) => s.id);
  if (stepIds.length > 0) {
    await db.workflowStep.updateMany({
      where: { id: { in: stepIds } },
      data: { status: "skipped" },
    });
  }
  const confirmStep = wf.steps[wf.currentStep];
  if (confirmStep && confirmStep.actionType === "confirm" && confirmStep.status !== "completed") {
    await db.workflowStep.update({
      where: { id: confirmStep.id },
      data: {
        status: "completed",
        completedAt: new Date(),
        output: JSON.stringify({ approved: false, note: "User rejected the prepared action." }),
      },
    });
  }
  await db.workflow.update({
    where: { id: workflowId },
    data: { status: "cancelled", completedAt: new Date() },
  });
  await logActivity(wf.userId, "workflow", `Workflow rejected by user: ${wf.title}`, { workflowId });
}

/** Retry a failed or blocked workflow from the first unfinished step. */
export async function retryWorkflow(workflowId: string): Promise<void> {
  const wf = await loadWorkflow(workflowId);
  if (!wf) return;
  const resettable = wf.steps.filter((s) => s.status !== "completed");
  if (resettable.length > 0) {
    await db.workflowStep.updateMany({
      where: { id: { in: resettable.map((s) => s.id) } },
      data: { status: "pending", error: null, startedAt: null, completedAt: null },
    });
  }
  const firstUnfinished = wf.steps.findIndex((s) => s.status !== "completed");
  await db.workflow.update({
    where: { id: workflowId },
    data: { status: "running", currentStep: firstUnfinished === -1 ? wf.steps.length : firstUnfinished },
  });
  await logActivity(wf.userId, "workflow", `Workflow retry initiated: ${wf.title}`, { workflowId });
  startWorkflow(workflowId);
}

/** Cancel a running or awaiting-approval workflow. */
export async function cancelWorkflow(workflowId: string): Promise<void> {
  const wf = await loadWorkflow(workflowId);
  if (!wf) return;
  await db.approval.updateMany({
    where: { workflowId, status: "pending" },
    data: { status: "rejected", decidedAt: new Date() },
  });
  const stepIds = wf.steps.filter((s) => s.status !== "completed").map((s) => s.id);
  if (stepIds.length > 0) {
    await db.workflowStep.updateMany({
      where: { id: { in: stepIds } },
      data: { status: "skipped" },
    });
  }
  await db.workflow.update({
    where: { id: workflowId },
    data: { status: "cancelled", completedAt: new Date() },
  });
  await logActivity(wf.userId, "workflow", `Workflow cancelled: ${wf.title}`, { workflowId });
}
