// Transcript (+ optional previous record) -> record, via Claude structured outputs. BYO key.
import Anthropic from "@anthropic-ai/sdk";
import { PROMPT, SCHEMA } from "./generated.js";
import type { RecordV2 } from "./types.js";

export const DEFAULT_MODEL = "claude-opus-5-5";

export function apiSchema(): any {
  const { $schema, title, ...rest } = SCHEMA;
  return rest;
}

export function userMessage(transcript: string, feedback?: string, previous?: RecordV2 | null, callNumber = 1): string {
  let msg = "";
  if (previous) msg += `<previous_record>\n${JSON.stringify(previous, null, 1)}\n</previous_record>\n\n`;
  msg += `<transcript call_number="${callNumber}">\n${transcript}\n</transcript>\n\n`;
  msg += previous ? "Return the updated record covering all calls (MERGE MODE)." : "Produce the requirements record.";
  if (feedback) msg += `\n\nYour previous record failed these checks. Fix them:\n${feedback}`;
  return msg;
}

export interface ExtractOptions {
  apiKey: string;
  model?: string;
  feedback?: string;
  previous?: RecordV2 | null;
  callNumber?: number;
  browser?: boolean; // true when the key is the visitor's own, used from their browser
}

export async function extract(transcript: string, o: ExtractOptions): Promise<RecordV2> {
  const client = new Anthropic({ apiKey: o.apiKey, dangerouslyAllowBrowser: !!o.browser });
  const stream = client.messages.stream({
    model: o.model ?? DEFAULT_MODEL,
    max_tokens: 64000,
    system: PROMPT,
    thinking: { type: "adaptive" },
    output_config: { effort: "high", format: { type: "json_schema", schema: apiSchema() } },
    messages: [{ role: "user", content: userMessage(transcript, o.feedback, o.previous, o.callNumber ?? 1) }],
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
