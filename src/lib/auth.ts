import { SignJWT, jwtVerify } from "jose";
import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { db } from "./db";

const SESSION_COOKIE = "jarvis_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days

// In production this MUST come from an environment variable / secret manager.
const SECRET = new TextEncoder().encode(
  process.env.AUTH_SECRET || "jarvis-local-dev-secret-change-in-production-01f3a9c7"
);

export class AuthError extends Error {
  constructor(message = "Unauthorized") {
    super(message);
    this.name = "AuthError";
  }
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export async function createSessionToken(userId: string): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_SECONDS}s`)
    .sign(SECRET);
}

export async function setSessionCookie(userId: string): Promise<void> {
  const token = await createSessionToken(userId);
  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
    secure: process.env.NODE_ENV === "production",
  });
}

export async function clearSessionCookie(): Promise<void> {
  const store = await cookies();
  store.delete(SESSION_COOKIE);
}

/** Returns the authenticated user (with preferences) or null. */
export async function getSessionUser() {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, SECRET);
    const userId = payload.sub;
    if (!userId) return null;
    return await db.user.findUnique({
      where: { id: userId },
      include: { preferences: true },
    });
  } catch {
    return null;
  }
}

/** Throws AuthError (401) when there is no valid session. */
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
