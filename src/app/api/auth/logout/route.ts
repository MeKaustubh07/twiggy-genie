import { sessionToken } from "@/auth/request";
import { clearedSessionCookie, destroySession } from "@/auth/sessions";
import { json, route } from "@/lib/http";

export const POST = route(async (request) => {
  const token = sessionToken(request);
  if (token) await destroySession(token);
  return json({ ok: true }, { headers: { "set-cookie": clearedSessionCookie() } });
});
