// Provider "openai-compatible": POST {baseUrl}/chat/completions. Works with vLLM, llama.cpp server, TGI, SGLang, Ollama and
// hosted endpoints that serve fine-tunes. Uses only fetch, so it runs in Node, browsers and Workers.
// jsonMode "schema": response_format json_schema (constrained decoding where the server supports it).
// jsonMode "prompt": the schema goes into the system prompt and the reply is parsed as JSON; the deterministic checks then
//   validate it against the schema locally (any "schema:" failure is sent back once, like every other check failure).
// jsonMode "auto" (default): "schema" first; if the server rejects response_format (400/404/415/422/501), "prompt".
import type { ProviderRequest } from "./extract.js";
import type { RecordV2 } from "./types.js";

class HttpStatusError extends Error { constructor(public status: number, message: string) { super(message); } }

const UNSUPPORTED = new Set([400, 404, 415, 422, 501]);

export function promptOnlySystem(system: string, schema: any): string {
  return `${system}\n\nOutput format: reply with exactly one JSON object and nothing else (no prose, no code fences). ` +
    `It must validate against this JSON Schema:\n${JSON.stringify(schema)}`;
}

/** Model text -> JSON. Drops <think> blocks (Qwen3 and other reasoning models) and code fences. */
export function parseModelJson(text: string): any {
  let t = text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(t);
  if (fence) t = fence[1];
  try { return JSON.parse(t); } catch { /* fall through */ }
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch { /* fall through */ } }
  throw new Error("model returned text that is not valid JSON");
}

async function post(r: ProviderRequest, body: any): Promise<any> {
  const url = r.baseUrl!.replace(/\/+$/, "") + "/chat/completions";
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...(r.apiKey ? { authorization: `Bearer ${r.apiKey}` } : {}) },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new HttpStatusError(res.status, `openai-compatible server ${res.status}: ${text.slice(0, 300)}`);
  try { return JSON.parse(text); } catch { throw new Error("openai-compatible server returned a body that is not JSON"); }
}

function content(resp: any): string {
  const choice = resp?.choices?.[0];
  if (!choice) throw new Error("openai-compatible server returned no choices");
  if (choice.message?.refusal) throw new Error(`model refused the request: ${String(choice.message.refusal).slice(0, 200)}`);
  if (choice.finish_reason === "length") throw new Error("output truncated (max_tokens)");
  const c = choice.message?.content;
  if (typeof c !== "string" || !c.trim()) throw new Error(`model returned no text (finish_reason: ${choice.finish_reason})`);
  return c;
}

export async function extractOpenAI(r: ProviderRequest): Promise<RecordV2> {
  if (!r.baseUrl) throw new Error('provider "openai-compatible" needs a base URL (--base-url or CTS_BASE_URL)');
  if (!r.model) throw new Error('provider "openai-compatible" needs a model id (--model or CTS_MODEL)');
  const mode = r.jsonMode ?? "auto";
  const base = { model: r.model, max_tokens: r.maxTokens ?? 16000, stream: false };
  if (mode !== "prompt") {
    try {
      const resp = await post(r, { ...base,
        messages: [{ role: "system", content: r.system }, { role: "user", content: r.user }],
        response_format: { type: "json_schema", json_schema: { name: "requirements_record", schema: r.schema, strict: false } } });
      return parseModelJson(content(resp));
    } catch (e: any) {
      if (mode === "schema" || !(e instanceof HttpStatusError && UNSUPPORTED.has(e.status))) throw e;
    }
  }
  const resp = await post(r, { ...base,
    messages: [{ role: "system", content: r.systemOverride ? r.system : promptOnlySystem(r.system, r.schema) }, { role: "user", content: r.user }] });
  return parseModelJson(content(resp));
}
