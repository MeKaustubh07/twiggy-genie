import { and, desc, eq, gt, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { chatMessages, chatSessions } from "@/db/schema";
import { AppError } from "@/lib/errors";
import { newSessionId } from "@/lib/ids";
import { emptyState, type GenieState, type PreviewCard, type TraceEntry, type TurnStats } from "./types";

export interface StoredMessage {
  role: "user" | "assistant";
  content: string;
  trace?: TraceEntry[];
  stats?: TurnStats;
  preview?: PreviewCard;
  order_id?: string;
  options?: string[];
}

/** Loads the user's chat session (or their latest, or a new one). Sessions are owned by one user. */
export async function loadSession(userId: string, sessionId?: string | null): Promise<{ id: string; state: GenieState; isNew: boolean }> {
  const db = await getDb();
  if (sessionId) {
    const [row] = await db.select().from(chatSessions).where(and(eq(chatSessions.id, sessionId), eq(chatSessions.userId, userId))).limit(1);
    if (!row) throw new AppError("NOT_FOUND", "That chat session does not exist.");
    return { id: row.id, state: { ...emptyState(), ...(row.state as Partial<GenieState>) }, isNew: false };
  }
  const id = newSessionId();
  await db.insert(chatSessions).values({ id, userId, state: emptyState() });
  return { id, state: emptyState(), isNew: true };
}

export async function latestSessionId(userId: string): Promise<string | null> {
  const db = await getDb();
  const [row] = await db.select({ id: chatSessions.id }).from(chatSessions).where(eq(chatSessions.userId, userId)).orderBy(desc(chatSessions.updatedAt)).limit(1);
  return row?.id ?? null;
}

export async function saveTurn(sessionId: string, userId: string, state: GenieState, messages: StoredMessage[]): Promise<void> {
  const db = await getDb();
  await db.update(chatSessions).set({ state, updatedAt: new Date() }).where(and(eq(chatSessions.id, sessionId), eq(chatSessions.userId, userId)));
  if (messages.length) await db.insert(chatMessages).values(messages.map((message) => ({ sessionId, userId, message })));
}

export async function sessionMessages(sessionId: string, userId: string, limit = 60): Promise<StoredMessage[]> {
  const db = await getDb();
  const rows = await db
    .select({ id: chatMessages.id, message: chatMessages.message })
    .from(chatMessages)
    .where(and(eq(chatMessages.sessionId, sessionId), eq(chatMessages.userId, userId)))
    .orderBy(desc(chatMessages.id))
    .limit(limit);
  return rows.reverse().map((r) => r.message as StoredMessage);
}

/** User messages in the last 24 hours, for the per-user daily cap that protects the shared model key. */
export async function messagesToday(userId: string): Promise<number> {
  const db = await getDb();
  const [row] = await db
    .select({ n: sql<number>`cast(count(*) as int)` })
    .from(chatMessages)
    .where(and(eq(chatMessages.userId, userId), gt(chatMessages.createdAt, new Date(Date.now() - 86_400_000)), sql`${chatMessages.message}->>'role' = 'user'`));
  return row?.n ?? 0;
}

