import { AppError, isAppError } from "./errors";

/** Bearer-only endpoints (MCP, eval token) may be called from anywhere: no cookies are involved, so open CORS is safe. */
export const OPEN_CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, content-type, accept, mcp-session-id, mcp-protocol-version, last-event-id",
  "Access-Control-Expose-Headers": "mcp-session-id, mcp-protocol-version",
  "Access-Control-Max-Age": "86400",
};

export function json(data: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "no-store");
  return new Response(JSON.stringify(data), { ...init, headers });
}

export function errorResponse(error: unknown, headers: Record<string, string> = {}): Response {
  // Next.js signals "this route is dynamic" during the build by throwing; that is control flow, not a failure.
  if (typeof (error as { digest?: unknown } | null)?.digest === "string") throw error;
  if (isAppError(error)) return json({ error: error.toJSON() }, { status: error.status, headers });
  console.error("unhandled error", error);
  return json({ error: { code: "INTERNAL", message: "Something went wrong on Twiggy's side." } }, { status: 500, headers });
}

const MAX_BODY_BYTES = 64 * 1024;

/** Reads a JSON object body. Empty bodies are treated as {} so simple POSTs work without ceremony. */
export async function readJson(request: Request): Promise<Record<string, unknown>> {
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) throw new AppError("VALIDATION", "Request body is too large.");
  if (raw.trim() === "") return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new AppError("VALIDATION", "Request body must be valid JSON.");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new AppError("VALIDATION", "Request body must be a JSON object.");
  return parsed as Record<string, unknown>;
}

/** Wraps a route handler so every failure becomes a consistent JSON error. */
export function route<Context = unknown>(fn: (request: Request, context: Context) => Promise<Response>) {
  return async (request: Request, context: Context): Promise<Response> => {
    try {
      return await fn(request, context);
    } catch (error) {
      return errorResponse(error);
    }
  };
}

export function optionalNumber(value: string | null): number | undefined {
  if (value === null || value.trim() === "") return undefined;
  const n = Number(value);
  if (!Number.isFinite(n)) throw new AppError("VALIDATION", `"${value}" is not a number.`);
  return n;
}

export function optionalBoolean(value: string | null): boolean | undefined {
  if (value === null || value.trim() === "") return undefined;
  return /^(true|1|yes)$/i.test(value.trim());
}

/** Best-effort fixed-window limiter. In-memory, so per server instance: a speed bump, not a guarantee. */
const windows = new Map<string, { start: number; count: number }>();

export function rateLimit(key: string, limit: number, windowMs: number): void {
  const now = Date.now();
  const entry = windows.get(key);
  if (!entry || now - entry.start > windowMs) {
    windows.set(key, { start: now, count: 1 });
    if (windows.size > 5000) for (const [k, v] of windows) if (now - v.start > windowMs) windows.delete(k);
    return;
  }
  entry.count += 1;
  if (entry.count > limit) throw new AppError("RATE_LIMITED", "Too many requests. Please wait a minute and try again.");
}

export function clientKey(request: Request): string {
  return (request.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
}
