import { db } from "./db";
import { createSupabaseServerClient } from "./supabase-server";

export class AuthError extends Error {
  constructor(message = "Unauthorized") {
    super(message);
    this.name = "AuthError";
  }
}

/**
 * Resolve the verified Supabase identity and mirror a lightweight profile into
 * Prisma so the existing JARVIS data models remain scoped by userId.
 * Supabase owns credentials and sessions; Prisma never stores user passwords.
 */
export async function getSessionUser() {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;

  const authUser = data.user;
  const isGuest = authUser.is_anonymous === true;
  const email = authUser.email ?? `guest-${authUser.id}@jarvis.local`;
  const metadataName =
    typeof authUser.user_metadata?.name === "string"
      ? authUser.user_metadata.name
      : typeof authUser.user_metadata?.full_name === "string"
        ? authUser.user_metadata.full_name
        : null;
  const name = metadataName?.trim() || (isGuest ? "Guest" : email.split("@")[0]);

  // Older JARVIS accounts may already have this email under a locally
  // generated Prisma ID. Match by either stable Supabase ID or unique email
  // before creating; otherwise an ID-based upsert can collide on User.email.
  const existingUser =
    (await db.user.findUnique({
      where: { id: authUser.id },
      select: { id: true },
    })) ??
    (await db.user.findUnique({
      where: { email },
      select: { id: true },
    }));

  if (existingUser) {
    // Keep the existing Prisma ID so conversations and other related records
    // remain attached to the account. Supabase remains the source of identity.
    return db.user.update({
      where: { id: existingUser.id },
      data: { email, name },
      include: { preferences: true },
    });
  }

  return db.user.create({
    data: {
      id: authUser.id,
      email,
      name,
      passwordHash: "managed-by-supabase-auth",
    },
    include: { preferences: true },
  });
}

/** Throws AuthError (401) when there is no valid Supabase session. */
export async function requireUser() {
  const user = await getSessionUser();
  if (!user) throw new AuthError();
  return user;
}

/** Ensures a preferences row exists for the user and returns it. */
export async function ensurePreferences(userId: string) {
  const existing = await db.preferences.findUnique({ where: { userId } });
  if (existing) return existing;
  return db.preferences.create({ data: { userId } });
}

/** Revoke the current Supabase session and clear its auth cookies. */
export async function clearSessionCookie() {
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}
