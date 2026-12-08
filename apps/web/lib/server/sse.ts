import "server-only";
import { createRedis } from "@ominiflow/queue";

/** Server-Sent Events stream relaying Redis pub/sub channels to the browser. */
export function sseStream(channels: string[], signal: AbortSignal, initial?: () => Promise<unknown>) {
  const sub = createRedis();
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      const send = (data: string) => {
        try {
          controller.enqueue(enc.encode(`data: ${data}\n\n`));
        } catch {
          /* closed */
        }
      };
      sub.on("message", (_ch, msg) => send(msg));
      // Subscribe BEFORE taking the snapshot so no event can fall between the two.
      sub
        .subscribe(...channels)
        .then(async () => {
          if (initial) send(JSON.stringify(await initial()));
        })
        .catch(() => controller.close());
      const ping = setInterval(() => {
        try {
          controller.enqueue(enc.encode(": ping\n\n"));
        } catch {
          /* closed */
        }
      }, 15_000);
      signal.addEventListener("abort", () => {
        clearInterval(ping);
        sub.disconnect();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      });
    },
    cancel() {
      sub.disconnect();
    },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" } });
}
