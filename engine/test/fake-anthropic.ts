// A tiny local stand-in for the Anthropic Messages API (streaming). Point the SDK at it with
// ANTHROPIC_BASE_URL. Used by the CLI and API tests so they run offline at no cost.
import { createServer, type Server } from "node:http";

export interface FakeAnthropic {
  url: string;
  /** `key` is the API key the SDK sent (x-api-key or Authorization: Bearer, depending on SDK version). */
  requests: { url?: string; key?: string; body: any }[];
  /** Records the fake model returns, in order; the last one repeats. */
  replies: unknown[];
  close(): void;
}

function sse(text: string): string {
  const ev = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  return ev("message_start", { message: { id: "msg_test", type: "message", role: "assistant", model: "fake", content: [],
      stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }) +
    ev("content_block_start", { index: 0, content_block: { type: "text", text: "" } }) +
    ev("content_block_delta", { index: 0, delta: { type: "text_delta", text } }) +
    ev("content_block_stop", { index: 0 }) +
    ev("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } }) +
    ev("message_stop", {});
}

export async function startFakeAnthropic(): Promise<FakeAnthropic> {
  const fake: FakeAnthropic = { url: "", requests: [], replies: [], close: () => server.close() };
  const server: Server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      fake.requests.push({ url: req.url, key: ((req.headers["x-api-key"] as string | undefined) ?? req.headers.authorization?.replace(/^Bearer /, "")), body: JSON.parse(body) });
      const reply = fake.replies[Math.min(fake.requests.length - 1, fake.replies.length - 1)];
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(sse(JSON.stringify(reply)));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  fake.url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return fake;
}
