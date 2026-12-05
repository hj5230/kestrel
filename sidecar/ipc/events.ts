// Local-only, newline-framed events on the same private HTTP connection as RPC.
import { subscribe } from "../hub";
import { mcpStatuses } from "../mcp";

export function localEventStream(): Response {
  const encoder = new TextEncoder();
  let close = () => {};
  const body = new ReadableStream<Uint8Array>({
    start(stream) {
      let closed = false;
      const send = (line: string) => {
        if (closed) return;
        // A stalled webview must reconnect and resync, not build an unbounded event backlog.
        if ((stream.desiredSize ?? 0) <= 0) { close(); stream.error(new Error("Event consumer fell behind")); return; }
        stream.enqueue(encoder.encode(`${line}\n`));
      };
      const off = subscribe(event => send(JSON.stringify(event)));
      const heartbeat = setInterval(() => send(""), 5000);
      heartbeat.unref();
      close = () => { closed = true; off(); clearInterval(heartbeat); };
      send(JSON.stringify({ type: "mcp_status", servers: mcpStatuses() }));
    },
    cancel() { close(); },
  }, { highWaterMark: 256 });
  return new Response(body, { headers: { "content-type": "application/x-ndjson", "cache-control": "no-store" } });
}
