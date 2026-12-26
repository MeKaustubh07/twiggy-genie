import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { guardEvents } from "@/db/schema";

/**
 * Guardrail ledger. Every refusal the policy makes is recorded with who, what and why.
 * It is what the eval script counts, what the UI shows in the trace, and what an
 * operator would read after an incident.
 */
export type GuardKind =
  | "ALLERGEN_BLOCKED"
  | "DIET_VIOLATION"
  | "RESTAURANT_CLOSED"
  | "OUT_OF_DELIVERY_AREA"
  | "RECONFIRMATION_REQUIRED"
  | "CONFIRMATION_REJECTED"
  | "PLACE_WITHOUT_USER_YES";

export async function recordGuardEvent(userId: string, kind: GuardKind, detail: Record<string, unknown>): Promise<void> {
  try {
    const db = await getDb();
    await db.insert(guardEvents).values({ userId, kind, detail });
  } catch (error) {
    // The ledger must never be the reason a refusal fails to reach the caller.
    console.error("guard ledger write failed", error);
  }
}

export async function recentGuardEvents(userId: string, limit = 20) {
  const db = await getDb();
  const rows = await db.select().from(guardEvents).where(eq(guardEvents.userId, userId)).orderBy(desc(guardEvents.id)).limit(limit);
  return rows.map((r) => ({ kind: r.kind, detail: r.detail, at: r.at.toISOString() }));
}
