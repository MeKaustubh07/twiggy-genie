import { createSession, sessionCookie } from "@/auth/sessions";
import { createUser, parseProfileInput, publicProfile, type ProfileInput } from "@/auth/users";
import { DEMO_USERS } from "@/db/seed";
import { clientKey, json, rateLimit, readJson, route } from "@/lib/http";

/**
 * One-click private account for reviewers: a brand-new user with a persona's profile (or
 * the profile in the body) and a session cookie. Unlike the shared demo logins, nobody
 * else can touch this user's cart or orders.
 */
export const POST = route(async (request) => {
  rateLimit(`guest:${clientKey(request)}`, 30, 10 * 60_000);
  const body = await readJson(request);
  const persona = DEMO_USERS.find((u) => u.name.toLowerCase() === String(body.persona ?? "").toLowerCase());
  const input: ProfileInput = persona
    ? { name: `${persona.name} (guest)`, diet: persona.diet, allergens: persona.allergens, city: persona.city, area: persona.area, address_line: persona.addressLine, budget: persona.budget }
    : (body as ProfileInput);
  const columns = parseProfileInput(input, { strict: true, requireDiet: true });
  const profile = await createUser({ kind: "web", name: columns.name ?? "Guest", ...columns });
  const session = await createSession(profile.userId);
  return json({ profile: publicProfile(profile) }, { status: 201, headers: { "set-cookie": sessionCookie(session.token, session.expiresAt) } });
});
