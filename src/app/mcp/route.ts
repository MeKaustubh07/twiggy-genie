import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { bearerToken } from "@/auth/request";
import { userIdForBearer } from "@/auth/tokens";
import { OPEN_CORS } from "@/lib/http";
import { normalizeJsonRpc } from "@/mcp/normalize";
import { createTwiggyMcpServer } from "@/mcp/server";

/**
 * Twiggy MCP endpoint: Streamable HTTP, stateless, one bearer token per user.
 *
 * Stateless means every POST is self-contained: authenticate, build a server bound to
 * that user, answer, discard. There is no session to pin to an instance, so it scales
 * horizontally on serverless and any MCP client (Claude Desktop, Cursor, MCP Inspector)
 * can talk to it with nothing more than the URL and an Authorization header.
 */
export const maxDuration = 60;

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(OPEN_CORS)) headers.set(key, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function rpcError(status: number, code: number, message: string, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ jsonrpc: "2.0", error: { code, message }, id: null }), {
    status,
    headers: { "content-type": "application/json", ...OPEN_CORS, ...extraHeaders },
  });
}

export async function POST(request: Request): Promise<Response> {
  const token = bearerToken(request);
  const userId = token ? await userIdForBearer(token) : null;
  if (!userId) {
    return rpcError(401, -32001, "Unauthorized. Send 'Authorization: Bearer <token>'. Get a token from the Twiggy profile page or POST /api/eval/token.", {
      "WWW-Authenticate": 'Bearer realm="twiggy-mcp"',
    });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return rpcError(400, -32700, "Parse error: the request body must be JSON.");
  }

  const server = createTwiggyMcpServer(userId);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  try {
    await server.connect(transport);
    const response = await transport.handleRequest(request, { parsedBody: normalizeJsonRpc(body) });
    return withCors(response);
  } catch (error) {
    console.error("mcp transport failure", error);
    return rpcError(500, -32603, "Internal server error.");
  } finally {
    void server.close().catch(() => undefined);
  }
}

const methodNotAllowed = () => rpcError(405, -32000, "Method not allowed. This MCP server is stateless: use POST.", { Allow: "POST, OPTIONS" });

export const GET = methodNotAllowed;
export const DELETE = methodNotAllowed;

export function OPTIONS(): Response {
  return new Response(null, { status: 204, headers: OPEN_CORS });
}
