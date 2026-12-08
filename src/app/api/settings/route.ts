import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { AuthError, ensurePreferences, requireUser } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import type { PreferencesDto, SessionUserDto } from "@/lib/types";

const preferencesSchema = z.object({
  voiceEnabled: z.boolean().optional(),
  voiceRate: z
    .number()
    .min(0.5, "Voice rate must be between 0.5 and 2")
    .max(2, "Voice rate must be between 0.5 and 2")
    .optional(),
  personaStyle: z.enum(["professional", "friendly", "concise"]).optional(),
  addressAs: z
    .string()
    .trim()
    .min(1, "Address-as cannot be empty")
    .max(40, "Address-as must be 40 characters or fewer")
    .optional(),
  simulationMode: z.boolean().optional(),
  autoApproveRead: z.boolean().optional(),
});

const patchSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Name cannot be empty")
    .max(60, "Name must be 60 characters or fewer")
    .optional(),
  preferences: preferencesSchema.optional(),
});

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

/** Update profile name and/or assistant preferences. */
export async function PATCH(req: Request) {
  try {
    const user = await requireUser();

    const body: unknown = await req.json().catch(() => null);
    const result = patchSchema.safeParse(body);
    if (!result.success) {
      return NextResponse.json(
        { error: result.error.issues[0]?.message ?? "Invalid request" },
        { status: 400 },
      );
    }

    const { name, preferences } = result.data;
    if (name === undefined && preferences === undefined) {
      return NextResponse.json(
        { error: "Provide a name or preferences to update" },
        { status: 400 },
      );
    }

    let currentUser = user;
    if (name !== undefined) {
      currentUser = await db.user.update({
        where: { id: user.id },
        data: { name },
        include: { preferences: true },
      });
    }

    const prefsData: {
      voiceEnabled?: boolean;
      voiceRate?: number;
      personaStyle?: string;
      addressAs?: string;
      simulationMode?: boolean;
      autoApproveRead?: boolean;
    } = {};
    if (preferences) {
      if (preferences.voiceEnabled !== undefined)
        prefsData.voiceEnabled = preferences.voiceEnabled;
      if (preferences.voiceRate !== undefined)
        prefsData.voiceRate = preferences.voiceRate;
      if (preferences.personaStyle !== undefined)
        prefsData.personaStyle = preferences.personaStyle;
      if (preferences.addressAs !== undefined)
        prefsData.addressAs = preferences.addressAs;
      if (preferences.simulationMode !== undefined)
        prefsData.simulationMode = preferences.simulationMode;
      if (preferences.autoApproveRead !== undefined)
        prefsData.autoApproveRead = preferences.autoApproveRead;
    }

    let prefs =
      currentUser.preferences ?? (await ensurePreferences(user.id));
    if (Object.keys(prefsData).length > 0) {
      prefs = await db.preferences.update({
        where: { userId: user.id },
        data: prefsData,
      });
      await logActivity(user.id, "system", "Preferences updated");
    }

    const userDto: SessionUserDto = {
      id: currentUser.id,
      email: currentUser.email,
      name: currentUser.name,
      createdAt: currentUser.createdAt.toISOString(),
    };

    return NextResponse.json({
      user: userDto,
      preferences: toPreferencesDto(prefs),
    });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[settings/update]", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
