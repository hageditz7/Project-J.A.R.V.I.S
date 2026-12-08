import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { AuthError, requireUser } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import {
  getProviderMeta,
  type IntegrationProviderMeta,
} from "@/lib/integrations-registry";
import type {
  IntegrationDto,
  IntegrationMode,
  IntegrationProvider,
  IntegrationStatus,
} from "@/lib/types";

type RouteContext = { params: Promise<{ provider: string }> };

const connectSchema = z.object({
  mode: z.enum(["simulation", "live"]),
  accountLabel: z
    .string()
    .trim()
    .min(1, "Account label cannot be empty")
    .max(80, "Account label must be 80 characters or fewer")
    .optional(),
});

function isIntegrationStatus(value: string): value is IntegrationStatus {
  return (
    value === "disconnected" ||
    value === "awaiting_configuration" ||
    value === "connected"
  );
}

function isIntegrationMode(value: string): value is IntegrationMode {
  return value === "simulation" || value === "live";
}

function toIntegrationDto(
  meta: IntegrationProviderMeta,
  row: {
    status: string;
    mode: string;
    accountLabel: string | null;
    connectedAt: Date | null;
  },
): IntegrationDto {
  return {
    provider: meta.provider,
    name: meta.name,
    category: meta.category,
    description: meta.description,
    capabilities: meta.capabilities,
    scopes: meta.scopes,
    status: isIntegrationStatus(row.status) ? row.status : "disconnected",
    mode: isIntegrationMode(row.mode) ? row.mode : "simulation",
    accountLabel: row.accountLabel,
    connectedAt: row.connectedAt ? row.connectedAt.toISOString() : null,
  };
}

/**
 * Connect an integration.
 *
 * Simulation mode links immediately with sandbox behavior. Live mode marks the
 * integration as awaiting_configuration: real Google/Meta API access requires
 * server-side OAuth client credentials configured by the platform operator,
 * so we stay honest and never pretend live access is granted.
 */
export async function POST(req: Request, { params }: RouteContext) {
  try {
    const user = await requireUser();
    const { provider } = await params;

    const meta = getProviderMeta(provider);
    if (!meta) {
      return NextResponse.json(
        { error: "Unknown integration provider" },
        { status: 404 },
      );
    }

    const body: unknown = await req.json().catch(() => null);
    const result = connectSchema.safeParse(body);
    if (!result.success) {
      return NextResponse.json(
        { error: result.error.issues[0]?.message ?? "Invalid request" },
        { status: 400 },
      );
    }

    const { mode, accountLabel } = result.data;
    const providerKey = meta.provider as IntegrationProvider;

    let row;
    if (mode === "simulation") {
      row = await db.integration.upsert({
        where: { userId_provider: { userId: user.id, provider: providerKey } },
        create: {
          userId: user.id,
          provider: providerKey,
          status: "connected",
          mode: "simulation",
          accountLabel: accountLabel ?? "Simulation Link",
          connectedAt: new Date(),
        },
        update: {
          status: "connected",
          mode: "simulation",
          accountLabel: accountLabel ?? "Simulation Link",
          connectedAt: new Date(),
        },
      });
      await logActivity(user.id, "integration", `${meta.name} linked (simulation mode)`);
    } else {
      row = await db.integration.upsert({
        where: { userId_provider: { userId: user.id, provider: providerKey } },
        create: {
          userId: user.id,
          provider: providerKey,
          status: "awaiting_configuration",
          mode: "live",
          accountLabel: accountLabel ?? null,
          connectedAt: null,
        },
        update: {
          status: "awaiting_configuration",
          mode: "live",
          accountLabel: accountLabel ?? null,
          connectedAt: null,
        },
      });
      await logActivity(
        user.id,
        "integration",
        `${meta.name} live connection requested — awaiting platform OAuth credentials`,
      );
    }

    return NextResponse.json({ integration: toIntegrationDto(meta, row) });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[integrations/connect]", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/** Disconnect an integration and reset it to simulation defaults. */
export async function DELETE(_req: Request, { params }: RouteContext) {
  try {
    const user = await requireUser();
    const { provider } = await params;

    const meta = getProviderMeta(provider);
    if (!meta) {
      return NextResponse.json(
        { error: "Unknown integration provider" },
        { status: 404 },
      );
    }

    const providerKey = meta.provider as IntegrationProvider;
    await db.integration.upsert({
      where: { userId_provider: { userId: user.id, provider: providerKey } },
      create: {
        userId: user.id,
        provider: providerKey,
        status: "disconnected",
        mode: "simulation",
        accountLabel: null,
        connectedAt: null,
      },
      update: {
        status: "disconnected",
        mode: "simulation",
        accountLabel: null,
        connectedAt: null,
      },
    });

    await logActivity(user.id, "integration", `${meta.name} disconnected`);

    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[integrations/disconnect]", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
