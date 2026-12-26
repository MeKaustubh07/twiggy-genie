import type { Profile } from "@/commerce/types";
import { AppError } from "@/lib/errors";
import { SESSION_COOKIE, userIdForSession } from "./sessions";
import { userIdForBearer } from "./tokens";
import { getProfile } from "./users";

export function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
  return match ? match[1] : null;
}

export function sessionToken(request: Request): string | null {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SESSION_COOKIE) return rest.join("=") || null;
  }
  return null;
}

/**
 * Who is calling? A bearer token (MCP clients, REST scripts) or the session cookie
 * (the web app). The user id only ever comes from here, never from a request body,
 * which is what keeps every cart and order tied to exactly one user.
 */
export async function authenticate(request: Request): Promise<string | null> {
  const bearer = bearerToken(request);
  if (bearer) return userIdForBearer(bearer);
  const session = sessionToken(request);
  return session ? userIdForSession(session) : null;
}

export async function requireUser(request: Request): Promise<Profile> {
  const userId = await authenticate(request);
  if (!userId) throw new AppError("UNAUTHENTICATED", "Sign in, or send a valid 'Authorization: Bearer <token>' header.");
  return getProfile(userId);
}
