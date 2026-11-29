import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { AuthError, requireUser } from "@/lib/auth";
import { INTEGRATION_PROVIDERS } from "@/lib/integrations-registry";
import type {
  IntegrationDto,
  IntegrationMode,
  IntegrationStatus,
} from "@/lib/types";

type IntegrationRow = {
  status: string;
  mode: string;
  accountLabel: string | null;
  connectedAt: Date | null;
};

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
  provider: (typeof INTEGRATION_PROVIDERS)[number],
  row: IntegrationRow | null,
): IntegrationDto {
  return {
    provider: provider.provider,
    name: provider.name,
    category: provider.category,
    description: provider.description,
    capabilities: provider.capabilities,
    scopes: provider.scopes,
    status: row && isIntegrationStatus(row.status) ? row.status : "disconnected",
    mode: row && isIntegrationMode(row.mode) ? row.mode : "simulation",
    accountLabel: row?.accountLabel ?? null,
    connectedAt: row?.connectedAt ? row.connectedAt.toISOString() : null,
  };
}

/**
 * Registry view of all supported integrations merged with the user's
 * connection state. Read-only: no rows are created on GET.
 */
export async function GET() {
  try {
    const user = await requireUser();

    const rows = await db.integration.findMany({ where: { userId: user.id } });
    const byProvider = new Map(rows.map((row) => [row.provider, row]));

    const integrations: IntegrationDto[] = INTEGRATION_PROVIDERS.map((provider) =>
      toIntegrationDto(provider, byProvider.get(provider.provider) ?? null),
    );

    return NextResponse.json({ integrations });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[integrations/list]", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
