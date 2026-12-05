// A tiny local stand-in for an OpenAI-compatible /v1/chat/completions server (vLLM, llama.cpp, hosted fine-tunes).
// Used by the provider and eval tests so they run offline at no cost.
import { createServer, type Server } from "node:http";

export interface FakeOpenAI {
  url: string; // base URL including /v1
  requests: { url?: string; key?: string; body: any }[];
  /** Replies in order (the last one repeats). An object is returned as JSON text; a string is returned as-is;
   *  `{ __status: 400 }` answers that HTTP status; `{ __finish: "length" }` a truncated reply. */
  replies: unknown[];
  /** When true, any request with response_format gets 400 (a server without JSON-schema support). */
  rejectResponseFormat: boolean;
  close(): void;
}

export async function startFakeOpenAI(): Promise<FakeOpenAI> {
  const fake: FakeOpenAI = { url: "", requests: [], replies: [], rejectResponseFormat: false, close: () => server.close() };
  const server: Server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const parsed = JSON.parse(body);
      fake.requests.push({ url: req.url, key: req.headers.authorization?.replace(/^Bearer /, ""), body: parsed });
      if (fake.rejectResponseFormat && parsed.response_format) {
        res.writeHead(400, { "content-type": "application/json" });
        return res.end(JSON.stringify({ error: { message: "response_format is not supported" } }));
      }
      const r: any = fake.replies[Math.min(fake.requests.length - 1, fake.replies.length - 1)];
      if (r && r.__status) { res.writeHead(r.__status, { "content-type": "application/json" }); return res.end('{"error":{"message":"boom"}}'); }
      const text = typeof r === "string" ? r : JSON.stringify(r);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: "chatcmpl-test", object: "chat.completion", model: parsed.model,
        choices: [{ index: 0, message: { role: "assistant", content: r && r.__finish ? "{\"partial\": " : text },
          finish_reason: r && r.__finish ? r.__finish : "stop" }] }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  fake.url = `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`;
  return fake;
}
