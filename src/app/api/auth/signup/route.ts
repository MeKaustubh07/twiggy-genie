import { eq } from "drizzle-orm";
import { hashPassword } from "@/auth/passwords";
import { createSession, sessionCookie } from "@/auth/sessions";
import { createUser, parseProfileInput, publicProfile, type ProfileInput } from "@/auth/users";
import { getDb } from "@/db/client";
import { users } from "@/db/schema";
import { AppError } from "@/lib/errors";
import { clientKey, json, rateLimit, readJson, route } from "@/lib/http";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const POST = route(async (request) => {
  rateLimit(`signup:${clientKey(request)}`, 20, 10 * 60_000);
  const body = await readJson(request);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!EMAIL.test(email) || email.length > 254) throw new AppError("VALIDATION", "Enter a valid email address.");
  if (password.length < 8 || password.length > 200) throw new AppError("VALIDATION", "Password must be at least 8 characters.");

  const columns = parseProfileInput(body as ProfileInput, { strict: true, requireDiet: true });
  const db = await getDb();
  const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
  if (taken) throw new AppError("CONFLICT", "An account with that email already exists. Log in instead.");

  const profile = await createUser({ kind: "web", email, passwordHash: await hashPassword(password), name: columns.name ?? email.split("@")[0], ...columns });
  const session = await createSession(profile.userId);
  return json({ profile: publicProfile(profile) }, { status: 201, headers: { "set-cookie": sessionCookie(session.token, session.expiresAt) } });
});
