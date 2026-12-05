// Provider "claude-code": runs the local Claude Code CLI (`claude -p --json-schema`) with the user's own Claude login
// (for example a Max plan). For development and evals only; Node only (child_process), never in a browser or Worker.
// Importing this module registers the provider. The child gets no ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN /
// ANTHROPIC_BASE_URL, so it always uses the CLI login and never bills an API key by accident.
// Isolation: no tools, no MCP servers, no slash commands, no settings files, and an empty temp dir as cwd.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerProvider, type ProviderRequest } from "./extract.js";
import type { RecordV2 } from "./types.js";

export const CLAUDE_CODE_DEFAULT_MODEL = "opus";
const STRIP = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL"];

export function claudeArgs(model: string, schema: any): string[] {
  return ["-p", "--model", model, "--output-format", "json", "--json-schema", JSON.stringify(schema), "--tools", "",
    "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}', "--disable-slash-commands", "--setting-sources", ""];
}

export async function extractClaudeCode(r: ProviderRequest): Promise<RecordV2> {
  const bin = process.env.CTS_CLAUDE_BIN || "claude";
  const timeoutMs = Number(process.env.CTS_CLAUDE_TIMEOUT_MS) || 900_000;
  const env = { ...process.env };
  for (const k of STRIP) delete env[k];
  const cwd = mkdtempSync(join(tmpdir(), "cts-claude-"));
  try {
    const { code, stdout, stderr } = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
      const p = spawn(bin, claudeArgs(r.model ?? CLAUDE_CODE_DEFAULT_MODEL, r.schema), { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
      let stdout = "", stderr = "";
      const timer = setTimeout(() => p.kill("SIGTERM"), timeoutMs);
      p.stdout.on("data", (d) => (stdout += d));
      p.stderr.on("data", (d) => (stderr += d));
      p.on("error", (e) => { clearTimeout(timer); reject(new Error(`could not start ${bin}: ${e.message}`)); });
      p.on("close", (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
      p.stdin.end(`${r.system}\n\n${r.user}`);
    });
    if (code !== 0) throw new Error(`claude -p failed (exit ${code}): ${(stderr || stdout).slice(-1000)}`);
    let out: any;
    try { out = JSON.parse(stdout); } catch { throw new Error("claude -p printed output that is not JSON"); }
    if (out.is_error) throw new Error(`claude -p error: ${String(out.result).slice(0, 500)}`);
    const data = out.structured_output ?? out.result;
    if (typeof data !== "string") return data;
    try { return JSON.parse(data); } catch { throw new Error("model returned text that is not valid JSON"); }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

registerProvider("claude-code", extractClaudeCode);
