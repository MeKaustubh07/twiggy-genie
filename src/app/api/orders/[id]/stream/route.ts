import { requireUser } from "@/auth/request";
import { getOrder } from "@/commerce/orders";
import { errorResponse } from "@/lib/http";

/**
 * Live order tracking over Server-Sent Events. The stream re-reads the order every two
 * seconds (each read advances the simulator) and pushes an event whenever the status
 * changes, then closes at DELIVERED or CANCELLED. EventSource reconnects by itself if a
 * serverless instance recycles the connection.
 */
export const maxDuration = 300;

const POLL_MS = 2000;
const MAX_STREAM_MS = 280_000;

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  let userId: string;
  let orderId: string;
  try {
    userId = (await requireUser(request)).userId;
    orderId = (await getOrder(userId, (await params).id)).order_id; // 404 before the stream opens, not inside it
  } catch (error) {
    return errorResponse(error);
  }

  const encoder = new TextEncoder();
  const started = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let lastStatus = "";
      let lastMinutes = -1;
      const send = (event: string, data: unknown) => controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      const finish = () => {
        if (closed) return;
        closed = true;
        clearTimeout(timer);
        try {
          controller.close();
        } catch {
          /* already closed by the client */
        }
      };
      const tick = async () => {
        if (closed) return;
        try {
          const order = await getOrder(userId, orderId);
          if (order.status !== lastStatus) {
            lastStatus = order.status;
            lastMinutes = order.minutes_remaining;
            send("status", order);
          } else if (order.minutes_remaining !== lastMinutes) {
            lastMinutes = order.minutes_remaining;
            send("progress", { order_id: order.order_id, status: order.status, minutes_remaining: order.minutes_remaining });
          } else {
            controller.enqueue(encoder.encode(": keep-alive\n\n"));
          }
          if (order.status === "DELIVERED" || order.status === "CANCELLED") return finish();
          if (Date.now() - started > MAX_STREAM_MS) return finish();
        } catch {
          return finish();
        }
        timer = setTimeout(tick, POLL_MS);
      };
      request.signal.addEventListener("abort", finish);
      void tick();
    },
    cancel() {
      closed = true;
      clearTimeout(timer);
    },
  });

  return new Response(stream, {
    headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" },
  });
}
