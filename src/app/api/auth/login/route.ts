import { eq } from "drizzle-orm";
import { hashPassword, verifyPassword } from "@/auth/passwords";
import { createSession, sessionCookie } from "@/auth/sessions";
import { publicProfile, toProfile } from "@/auth/users";
import { getDb } from "@/db/client";
import { users } from "@/db/schema";
import { AppError } from "@/lib/errors";
import { clientKey, json, rateLimit, readJson, route } from "@/lib/http";

/** Verified against when the email is unknown, so response time does not reveal which emails exist. */
let dummyHash: Promise<string> | null = null;

export const POST = route(async (request) => {
  const body = await readJson(request);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  rateLimit(`login:${clientKey(request)}:${email}`, 10, 10 * 60_000);

  const db = await getDb();
  const [row] = email ? await db.select().from(users).where(eq(users.email, email)) : [];
  dummyHash ??= hashPassword("not-a-real-password");
  const valid = await verifyPassword(password, row?.passwordHash ?? (await dummyHash));
  if (!row || !row.passwordHash || !valid) throw new AppError("UNAUTHENTICATED", "Wrong email or password.");

  const session = await createSession(row.id);
  return json({ profile: publicProfile(toProfile(row)) }, { headers: { "set-cookie": sessionCookie(session.token, session.expiresAt) } });
});
