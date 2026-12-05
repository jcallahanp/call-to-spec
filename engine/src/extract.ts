// Transcript (+ optional previous record) -> record. The model is pluggable (docs/models.md):
//   "anthropic"          Claude via the Messages API with structured outputs (default; BYO key).
//   "openai-compatible"  any /v1/chat/completions server (vLLM, llama.cpp, TGI, hosted fine-tunes): openai.ts.
//   "claude-code"        local `claude -p` (Claude Code login; Node only): claude-code.ts registers it on import.
import Anthropic from "@anthropic-ai/sdk";
import { PROMPT, SCHEMA } from "./generated.js";
import { extractOpenAI } from "./openai.js";
import type { RecordV2 } from "./types.js";

export const DEFAULT_MODEL = "claude-opus-5-5";
export const PROVIDERS = ["anthropic", "openai-compatible", "claude-code"] as const;
export type ProviderName = (typeof PROVIDERS)[number];

export function apiSchema(): any {
  const { $schema, title, ...rest } = SCHEMA;
  return rest;
}

/** Named user-message templates. {call_number} and {transcript} are filled in. "native" is the built-in wrapper. */
export const USER_TEMPLATES: Record<string, string> = {
  native: '<transcript call_number="{call_number}">\n{transcript}\n</transcript>\n\nProduce the requirements record.',
  training: "Transcript (call {call_number}):\n\n{transcript}",
};

export function userMessage(transcript: string, feedback?: string, previous?: RecordV2 | null, callNumber = 1,
  template?: string): string {
  let msg = "";
  if (template && !previous) {
    msg = (USER_TEMPLATES[template] ?? template).replace(/\{call_number\}/g, String(callNumber))
      .split("{transcript}").join(transcript);
    if (feedback) msg += `\n\nYour previous record failed these checks. Fix them:\n${feedback}`;
    return msg;
  }
  if (previous) msg += `<previous_record>\n${JSON.stringify(previous, null, 1)}\n</previous_record>\n\n`;
  msg += `<transcript call_number="${callNumber}">\n${transcript}\n</transcript>\n\n`;
  msg += previous ? "Return the updated record covering all calls (MERGE MODE)." : "Produce the requirements record.";
  if (feedback) msg += `\n\nYour previous record failed these checks. Fix them:\n${feedback}`;
  return msg;
}

/** Which model answers one step, and how to reach it. */
export interface ProviderConfig {
  provider?: ProviderName;   // default "anthropic"
  apiKey?: string;           // anthropic: required. openai-compatible: optional (sent as Bearer). claude-code: unused.
  model?: string;            // anthropic: default DEFAULT_MODEL. openai-compatible: required. claude-code: default "opus".
  baseUrl?: string;          // openai-compatible: e.g. http://127.0.0.1:8080/v1 (required)
  jsonMode?: "auto" | "schema" | "prompt"; // openai-compatible: response_format json_schema, prompt-only JSON, or try schema then prompt
  maxTokens?: number;        // openai-compatible: max_tokens (default 16000)
  browser?: boolean;         // anthropic: true when the key is the visitor's own, used from their browser
  system?: string;           // replaces the built-in system prompt verbatim (e.g. the exact prompt a fine-tune was trained on)
  userTemplate?: string;     // "native" (default), "training", or a template with {call_number} and {transcript}; single calls only
}

export interface ExtractOptions extends ProviderConfig {
  feedback?: string;
  previous?: RecordV2 | null;
  callNumber?: number;
}

/** What a provider receives: the full prompt split into system + user, the JSON schema, and its config. */
export interface ProviderRequest extends ProviderConfig { system: string; user: string; schema: any; systemOverride?: boolean }
export type ProviderFn = (req: ProviderRequest) => Promise<RecordV2>;

const registry = new Map<string, ProviderFn>();
/** Adds or replaces a provider. claude-code.ts calls this on import (it needs node:child_process). */
export function registerProvider(name: string, fn: ProviderFn) { registry.set(name, fn); }

export async function extract(transcript: string, o: ExtractOptions): Promise<RecordV2> {
  const name = o.provider ?? "anthropic";
  const fn = registry.get(name);
  if (!fn) throw new Error(name === "claude-code"
    ? 'provider "claude-code" runs only in Node: import "call-to-spec/claude-code" first'
    : `unknown provider ${JSON.stringify(name)} (one of: ${PROVIDERS.join(", ")})`);
  return fn({ ...o, system: o.system ?? PROMPT, systemOverride: o.system !== undefined,
    user: userMessage(transcript, o.feedback, o.previous, o.callNumber ?? 1, o.userTemplate), schema: apiSchema() });
}

async function extractAnthropic(r: ProviderRequest): Promise<RecordV2> {
  if (!r.apiKey) throw new Error('provider "anthropic" needs an API key');
  const client = new Anthropic({ apiKey: r.apiKey, dangerouslyAllowBrowser: !!r.browser });
  const stream = client.messages.stream({
    model: r.model ?? DEFAULT_MODEL,
    max_tokens: 64000,
    system: r.system,
    thinking: { type: "adaptive" },
    output_config: { effort: "high", format: { type: "json_schema", schema: r.schema } },
    messages: [{ role: "user", content: r.user }],
  } as any);
  const msg = await stream.finalMessage();
  if (msg.stop_reason === "refusal") {
    const category = (msg as any).stop_details?.category;
    throw new Error(`model refused the request${category ? ` (category: ${category})` : ""}`);
  }
  if (msg.stop_reason === "max_tokens") throw new Error("output truncated (max_tokens)");
  const text = msg.content.find((b: any) => b.type === "text") as any;
  if (!text || typeof text.text !== "string") throw new Error(`model returned no text block (stop_reason: ${msg.stop_reason})`);
  try { return JSON.parse(text.text); } catch { throw new Error("model returned text that is not valid JSON"); }
}

registerProvider("anthropic", extractAnthropic);
registerProvider("openai-compatible", extractOpenAI);
