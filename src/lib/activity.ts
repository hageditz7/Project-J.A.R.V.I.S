import { db } from "./db";

/** Records an audit/activity entry for the given user. Never throws. */
export async function logActivity(
  userId: string,
  type: string,
  message: string,
  meta?: Record<string, unknown>
): Promise<void> {
  try {
    await db.activity.create({
      data: {
        userId,
        type,
        message,
        meta: meta ? JSON.stringify(meta) : null,
      },
    });
  } catch (error) {
    console.error("[activity] failed to log:", error);
  }
}
