import { trackOrder } from "@/lib/commerce/orders";
import { requireUser, route } from "@/lib/http/api";

export const maxDuration = 300;

const FINAL = new Set(["DELIVERED", "CANCELLED"]);

/** Pushes an order's status to the browser whenever it changes. EventSource reconnects on its own. */
export const GET = route(async (request, { id }) => {
  const userId = await requireUser(request);
  let order = await trackOrder(userId, id);
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (text: string) => controller.enqueue(encoder.encode(text));
      const deadline = Date.now() + 280_000;
      let sent = "";
      try {
        while (!request.signal.aborted && Date.now() < deadline) {
          if (order.status !== sent) {
            send(`data: ${JSON.stringify(order)}\n\n`);
            sent = order.status;
          } else send(": waiting\n\n");
          if (FINAL.has(order.status)) break;
          await new Promise((resolve) => setTimeout(resolve, 3000));
          order = await trackOrder(userId, id);
        }
      } catch (error) {
        if (!request.signal.aborted) console.error("Order events stopped", error);
      }
      try {
        controller.close();
      } catch {
        // The browser already left.
      }
    },
  });
  return new Response(stream, {
    headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform" },
  });
});
