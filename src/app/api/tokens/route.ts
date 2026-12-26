import { requireUser } from "@/auth/request";
import { issueApiToken, listApiTokens } from "@/auth/tokens";
import { json, readJson, route } from "@/lib/http";

export const GET = route(async (request) => json({ tokens: await listApiTokens((await requireUser(request)).userId) }));

/** Creates a bearer token for an MCP client. The secret is in this response only; it cannot be retrieved later. */
export const POST = route(async (request) => {
  const user = await requireUser(request);
  const body = await readJson(request);
  const issued = await issueApiToken(user.userId, typeof body.label === "string" ? body.label : "MCP token");
  return json({ ...issued, mcp_url: `${new URL(request.url).origin}/mcp` }, { status: 201 });
});
