import { NextResponse } from "next/server";
import { ensurePreferences, getSessionUser } from "@/lib/auth";
import type { PreferencesDto, SessionUserDto } from "@/lib/types";

type PreferencesRow = {
  voiceEnabled: boolean;
  voiceRate: number;
  personaStyle: string;
  addressAs: string;
  simulationMode: boolean;
  autoApproveRead: boolean;
};

function toPreferencesDto(p: PreferencesRow): PreferencesDto {
  return {
    voiceEnabled: p.voiceEnabled,
    voiceRate: p.voiceRate,
    personaStyle:
      p.personaStyle === "friendly" || p.personaStyle === "concise"
        ? p.personaStyle
        : "professional",
    addressAs: p.addressAs,
    simulationMode: p.simulationMode,
    autoApproveRead: p.autoApproveRead,
  };
}

export async function GET() {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "No active session" }, { status: 401 });
    }

    const preferences = user.preferences ?? (await ensurePreferences(user.id));

    const userDto: SessionUserDto = {
      id: user.id,
      email: user.email,
      name: user.name,
      createdAt: user.createdAt.toISOString(),
    };

    return NextResponse.json({
      user: userDto,
      preferences: toPreferencesDto(preferences),
    });
  } catch (error) {
    console.error("[auth/me]", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
