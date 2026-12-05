// Flags + environment -> provider config for the extract steps and (optionally) the merge steps. Used by the CLI and eval.
//   provider: --provider | CTS_PROVIDER | "anthropic"      merge: --merge-provider | CTS_MERGE_PROVIDER | same as extract
//   model:    --model    | CTS_MODEL    | provider default  merge: --merge-model    | CTS_MERGE_MODEL    | (same provider: same model)
//   base URL: --base-url | CTS_BASE_URL                     merge: --merge-base-url | CTS_MERGE_BASE_URL | (same provider: same URL)
//   json mode (openai-compatible): --json-mode | CTS_JSON_MODE (auto|schema|prompt)
//   prompt (extract steps only): --system-file | CTS_SYSTEM_FILE (system prompt used verbatim)
//                                --user-template | CTS_USER_TEMPLATE (native|training|custom with {call_number} {transcript})
//   keys: anthropic -> ANTHROPIC_API_KEY; openai-compatible -> CTS_API_KEY (optional); claude-code -> none (CLI login)
import { readFileSync } from "node:fs";
import { DEFAULT_MODEL, PROVIDERS, type ProviderConfig, type ProviderName } from "./extract.js";
import { CLAUDE_CODE_DEFAULT_MODEL } from "./claude-code.js";

export interface ModelFlags { provider?: string; model?: string; baseUrl?: string; jsonMode?: string;
  mergeProvider?: string; mergeModel?: string; mergeBaseUrl?: string; systemFile?: string; userTemplate?: string }
export interface Resolved { extract: ProviderConfig; merge?: ProviderConfig; errors: string[] }

export const MODEL_FLAGS: Record<string, keyof ModelFlags> = {
  "--provider": "provider", "--model": "model", "--base-url": "baseUrl", "--json-mode": "jsonMode",
  "--merge-provider": "mergeProvider", "--merge-model": "mergeModel", "--merge-base-url": "mergeBaseUrl",
  "--system-file": "systemFile", "--user-template": "userTemplate",
};

function defaultModel(p: ProviderName): string | undefined {
  return p === "anthropic" ? DEFAULT_MODEL : p === "claude-code" ? CLAUDE_CODE_DEFAULT_MODEL : undefined;
}

function keyFor(p: ProviderName, env: NodeJS.ProcessEnv): string | undefined {
  return p === "anthropic" ? env.ANTHROPIC_API_KEY || undefined : p === "openai-compatible" ? env.CTS_API_KEY || undefined : undefined;
}

export function resolveModels(f: ModelFlags, env: NodeJS.ProcessEnv = process.env): Resolved {
  const errors: string[] = [];
  const asProvider = (v: string, what: string): ProviderName => {
    if (!(PROVIDERS as readonly string[]).includes(v)) errors.push(`${what} must be one of ${PROVIDERS.join(", ")} (got ${JSON.stringify(v)})`);
    return v as ProviderName;
  };
  const jsonMode = (f.jsonMode || env.CTS_JSON_MODE || undefined) as ProviderConfig["jsonMode"];
  if (jsonMode && !["auto", "schema", "prompt"].includes(jsonMode)) errors.push(`json mode must be auto, schema or prompt`);
  const provider = asProvider(f.provider || env.CTS_PROVIDER || "anthropic", "provider");
  const model = f.model || env.CTS_MODEL || defaultModel(provider);
  const baseUrl = f.baseUrl || env.CTS_BASE_URL || undefined;
  const extract: ProviderConfig = { provider, model, baseUrl, apiKey: keyFor(provider, env), jsonMode };
  const systemFile = f.systemFile || env.CTS_SYSTEM_FILE;
  if (systemFile) { try { extract.system = readFileSync(systemFile, "utf8"); } catch { errors.push(`cannot read system file ${systemFile}`); } }
  const tpl = f.userTemplate || env.CTS_USER_TEMPLATE;
  if (tpl) {
    if (!["native", "training"].includes(tpl) && !tpl.includes("{transcript}")) errors.push(`user template must be native, training or contain {transcript}`);
    else extract.userTemplate = tpl.replace(/\\n/g, "\n");
  }
  const validate = (c: ProviderConfig, step: string) => {
    if (c.provider === "anthropic" && !c.apiKey) errors.push(`${step}: set ANTHROPIC_API_KEY to your own Anthropic API key (or put it in a .env file)`);
    if (c.provider === "openai-compatible" && !c.baseUrl) errors.push(`${step}: provider openai-compatible needs --base-url or CTS_BASE_URL`);
    if (c.provider === "openai-compatible" && !c.model) errors.push(`${step}: provider openai-compatible needs --model or CTS_MODEL`);
  };
  validate(extract, "extract");
  const mp = f.mergeProvider || env.CTS_MERGE_PROVIDER, mm = f.mergeModel || env.CTS_MERGE_MODEL, mu = f.mergeBaseUrl || env.CTS_MERGE_BASE_URL;
  let merge: ProviderConfig | undefined;
  if (mp || mm || mu) {
    const p = mp ? asProvider(mp, "merge provider") : provider;
    const same = p === provider;
    merge = { provider: p, model: mm || (same ? model : defaultModel(p)), baseUrl: mu || (same ? baseUrl : undefined),
      apiKey: keyFor(p, env), jsonMode };
    validate(merge, "merge");
  }
  return { extract, merge, errors };
}

/** For logs and reports: provider, model and base URL, never the key. */
export function describe(c?: ProviderConfig): string {
  if (!c) return "";
  return `${c.provider ?? "anthropic"}:${c.model ?? ""}${c.baseUrl ? `@${c.baseUrl}` : ""}`;
}
