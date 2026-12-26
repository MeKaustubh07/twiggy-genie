import { and, desc, eq, isNull, like } from "drizzle-orm";
import { getDb } from "@/db/client";
import { apiTokens } from "@/db/schema";
import { AppError } from "@/lib/errors";
import { newSecret, sha256 } from "@/lib/ids";

/**
 * Personal access tokens: the bearer credential for MCP clients and the REST API.
 * The secret is shown exactly once; the database keeps only its SHA-256, so a leaked
 * database cannot be replayed against the API.
 */
const PREFIX = "twg";
const lastTouched = new Map<string, number>();

export async function issueApiToken(userId: string, label = "MCP token"): Promise<{ token: string; token_id: string }> {
  const token = newSecret(PREFIX);
  const tokenHash = sha256(token);
  const db = await getDb();
  await db.insert(apiTokens).values({ tokenHash, userId, label: label.trim().slice(0, 60) || "MCP token", hint: token.slice(-4) });
  return { token, token_id: tokenHash.slice(0, 12) };
}

export async function userIdForBearer(token: string): Promise<string | null> {
  if (!token.startsWith(`${PREFIX}_`) || token.length > 200) return null;
  const tokenHash = sha256(token);
  const db = await getDb();
  const [row] = await db
    .select({ userId: apiTokens.userId })
    .from(apiTokens)
    .where(and(eq(apiTokens.tokenHash, tokenHash), isNull(apiTokens.revokedAt)));
  if (!row) return null;
  // last_used_at is informational: write it at most once a minute per token.
  const now = Date.now();
  if (now - (lastTouched.get(tokenHash) ?? 0) > 60_000) {
    lastTouched.set(tokenHash, now);
    void db.update(apiTokens).set({ lastUsedAt: new Date(now) }).where(eq(apiTokens.tokenHash, tokenHash)).catch(() => undefined);
  }
  return row.userId;
}

export async function listApiTokens(userId: string) {
  const db = await getDb();
  const rows = await db.select().from(apiTokens).where(and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt))).orderBy(desc(apiTokens.createdAt));
  return rows.map((r) => ({
    token_id: r.tokenHash.slice(0, 12),
    label: r.label,
    ends_with: r.hint,
    created_at: r.createdAt.toISOString(),
    last_used_at: r.lastUsedAt?.toISOString() ?? null,
  }));
}

export async function revokeApiToken(userId: string, tokenId: string): Promise<void> {
  if (!/^[a-f0-9]{12}$/.test(tokenId)) throw new AppError("VALIDATION", "Unknown token id.");
  const db = await getDb();
  const revoked = await db
    .update(apiTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiTokens.userId, userId), like(apiTokens.tokenHash, `${tokenId}%`), isNull(apiTokens.revokedAt)))
    .returning({ hash: apiTokens.tokenHash });
  if (revoked.length === 0) throw new AppError("NOT_FOUND", "No active token with that id on this account.");
}
