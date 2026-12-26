import { requireUser } from "@/auth/request";
import { runTurn } from "@/genie/agent";
import type { GenieEvent } from "@/genie/types";
import { AppError } from "@/lib/errors";
import { errorResponse, rateLimit, readJson } from "@/lib/http";

export const maxDuration = 60;

/**
 * Genie's chat endpoint: one user message in, a Server-Sent Events stream out. The stream
 * carries reply text as it is written, every tool call with its result, the live cart, the
 * order preview and the placed order, so the UI can show what the agent is doing.
 */
export async function POST(request: Request): Promise<Response> {
  let userId: string;
  let message: string;
  let sessionId: string | null;
  let brain: "rules" | "auto";
  try {
    userId = (await requireUser(request)).userId;
    rateLimit(`chat:${userId}`, 20, 60_000);
    const body = await readJson(request);
    message = typeof body.message === "string" ? body.message.trim() : "";
    if (!message) throw new AppError("VALIDATION", "message is required.");
    if (message.length > 1000) throw new AppError("VALIDATION", "message is too long (1,000 characters at most).");
    sessionId = typeof body.session_id === "string" && body.session_id ? body.session_id : null;
    brain = body.brain === "rules" ? "rules" : "auto";
  } catch (error) {
    return errorResponse(error);
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: GenieEvent) => controller.enqueue(encoder.encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`));
      try {
        for await (const event of runTurn({ userId, sessionId, message, brain })) send(event);
      } catch (error) {
        console.error("genie stream failed", error);
        send({ type: "error", message: error instanceof AppError ? error.message : "Genie hit an unexpected problem. Nothing was ordered." });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" } });
}
