import { issueApiToken } from "@/auth/tokens";
import { createUser, parseProfileInput, publicProfile, type ProfileInput } from "@/auth/users";
import { clientKey, errorResponse, json, OPEN_CORS, rateLimit, readJson } from "@/lib/http";

/**
 * Contract endpoint for automated tests.
 *
 * POST a profile such as {"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}
 * and get back {"token":"..."}: a bearer token for a brand-new user with exactly that
 * profile, usable at /mcp and on the REST API.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    rateLimit(`eval:${clientKey(request)}`, 120, 60_000);
    const body = await readJson(request);
    const input = (body.profile && typeof body.profile === "object" && !Array.isArray(body.profile) ? body.profile : body) as ProfileInput;
    const columns = parseProfileInput(input, { strict: false, requireDiet: true });
    const profile = await createUser({ kind: "eval", name: columns.name ?? "Eval user", ...columns });
    const { token } = await issueApiToken(profile.userId, "Eval token");
    const origin = new URL(request.url).origin;
    return json({ token, token_type: "Bearer", mcp_url: `${origin}/mcp`, profile: publicProfile(profile) }, { headers: OPEN_CORS });
  } catch (error) {
    return errorResponse(error, OPEN_CORS);
  }
}

export function OPTIONS(): Response {
  return new Response(null, { status: 204, headers: OPEN_CORS });
}
