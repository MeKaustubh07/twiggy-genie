import { and, eq, gt, lt } from "drizzle-orm";
import { getDb } from "@/db/client";
import { sessions } from "@/db/schema";
import { config } from "@/lib/config";
import { newSecret, sha256 } from "@/lib/ids";

/** Browser sessions: an opaque random cookie, hashed at rest, revocable server-side. */
export const SESSION_COOKIE = "twiggy_session";

export async function createSession(userId: string): Promise<{ token: string; expiresAt: Date }> {
  const token = newSecret("tws");
  const expiresAt = new Date(Date.now() + config.sessionDays * 24 * 60 * 60 * 1000);
  const db = await getDb();
  await db.insert(sessions).values({ tokenHash: sha256(token), userId, expiresAt });
  // Opportunistic clean-up of this user's expired sessions.
  void db.delete(sessions).where(and(eq(sessions.userId, userId), lt(sessions.expiresAt, new Date()))).catch(() => undefined);
  return { token, expiresAt };
}

export async function userIdForSession(token: string): Promise<string | null> {
  if (!token.startsWith("tws_") || token.length > 200) return null;
  const db = await getDb();
  const [row] = await db
    .select({ userId: sessions.userId })
    .from(sessions)
    .where(and(eq(sessions.tokenHash, sha256(token)), gt(sessions.expiresAt, new Date())));
  return row?.userId ?? null;
}

export async function destroySession(token: string): Promise<void> {
  const db = await getDb();
  await db.delete(sessions).where(eq(sessions.tokenHash, sha256(token)));
}

export function sessionCookie(token: string, expiresAt: Date): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Expires=${expiresAt.toUTCString()}${secure}`;
}

export function clearedSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}
