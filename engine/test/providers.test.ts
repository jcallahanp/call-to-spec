// Model switch tests, offline: a local fake OpenAI-compatible server, a fake `claude` binary, and the fake Anthropic server.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { extract, run, parseModelJson, apiSchema } from "../src/index.js";
import "../src/claude-code.js";
import { resolveModels } from "../src/config.js";
import { startFakeOpenAI, type FakeOpenAI } from "./fake-openai.js";
import { startFakeAnthropic, type FakeAnthropic } from "./fake-anthropic.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const cli = join(root, "engine/src/cli.ts");
const call1 = readFileSync(join(root, "samples/staged-call-01.txt"), "utf8");
const call2 = readFileSync(join(root, "samples/staged-call-02.txt"), "utf8");
const good = JSON.parse(readFileSync(join(root, "fixtures/good-record.json"), "utf8"));
const merged = JSON.parse(readFileSync(join(root, "samples/runs/larkspur-1-2/requirements.json"), "utf8"));
const bad = structuredClone(good);
bad.requirements[0].source.quote = "We process ten thousand orders an hour.";

let oa: FakeOpenAI; let an: FakeAnthropic;
before(async () => { oa = await startFakeOpenAI(); an = await startFakeAnthropic(); });
after(() => { oa.close(); an.close(); });
const reset = (replies: unknown[]) => { oa.replies = replies; oa.requests = []; oa.rejectResponseFormat = false; };
const cfg = () => ({ provider: "openai-compatible" as const, baseUrl: oa.url, model: "student-8b" });

test("openai-compatible: sends system + user and a json_schema response_format; key as Bearer", async () => {
  reset([good]);
  const r = await extract(call1, { ...cfg(), apiKey: "sk-local" });
  assert.deepEqual(r, good);
  const q = oa.requests[0];
  assert.equal(q.url, "/v1/chat/completions");
  assert.equal(q.key, "sk-local");
  assert.equal(q.body.model, "student-8b");
  assert.equal(q.body.messages[0].role, "system");
  assert.match(q.body.messages[1].content, /<transcript call_number="1">/);
  assert.equal(q.body.response_format.type, "json_schema");
  assert.deepEqual(q.body.response_format.json_schema.schema, apiSchema());
});

test("openai-compatible: no key means no Authorization header", async () => {
  reset([good]);
  await extract(call1, cfg());
  assert.equal(oa.requests[0].key, undefined);
});

test("openai-compatible auto: server without response_format support falls back to prompt-only JSON", async () => {
  reset([good]); oa.rejectResponseFormat = true;
  const r = await extract(call1, cfg());
  assert.deepEqual(r, good);
  assert.equal(oa.requests.length, 2);
  assert.equal(oa.requests[1].body.response_format, undefined);
  assert.match(oa.requests[1].body.messages[0].content, /must validate against this JSON Schema/);
});

test("openai-compatible schema mode does not fall back; prompt mode never sends response_format", async () => {
  reset([good]); oa.rejectResponseFormat = true;
  await assert.rejects(extract(call1, { ...cfg(), jsonMode: "schema" }), /server 400/);
  reset([good]);
  await extract(call1, { ...cfg(), jsonMode: "prompt" });
  assert.equal(oa.requests.length, 1);
  assert.equal(oa.requests[0].body.response_format, undefined);
});

test("openai-compatible: <think> blocks and code fences are stripped; truncation and 500s are errors", async () => {
  reset(["<think>let me think</think>\n```json\n" + JSON.stringify(good) + "\n```"]);
  assert.deepEqual(await extract(call1, cfg()), good);
  reset([{ __finish: "length" }]);
  await assert.rejects(extract(call1, cfg()), /truncated/);
  reset([{ __status: 500 }]);
  await assert.rejects(extract(call1, cfg()), /server 500/);
  reset(["not json at all"]);
  await assert.rejects(extract(call1, cfg()), /not valid JSON/);
  assert.deepEqual(parseModelJson('Here: {"a": 1} done'), { a: 1 });
});

test("openai-compatible: run() retries once with the check failures", async () => {
  reset([bad, good]);
  const res = await run([call1], cfg());
  assert.equal(res.passed, true);
  assert.equal(oa.requests.length, 2);
  assert.match(oa.requests[1].body.messages[1].content, /failed these checks[\s\S]*quote not found/);
});

test("per-step choice: call 1 on the openai-compatible server, the merge on Anthropic", async () => {
  reset([good]); an.replies = [merged]; an.requests = [];
  const prev = process.env.ANTHROPIC_BASE_URL; process.env.ANTHROPIC_BASE_URL = an.url;
  try {
    const res = await run([call1, call2], { ...cfg(), merge: { provider: "anthropic", apiKey: "test-key", model: "claude-merge" } });
    assert.equal(res.passed, true, res.failures.join("\n"));
  } finally { if (prev === undefined) delete process.env.ANTHROPIC_BASE_URL; else process.env.ANTHROPIC_BASE_URL = prev; }
  assert.equal(oa.requests.length, 1);
  assert.equal(an.requests.length, 1);
  assert.equal(an.requests[0].body.model, "claude-merge");
  assert.match(an.requests[0].body.messages[0].content, /<previous_record>[\s\S]*MERGE MODE/);
});

test("unknown provider is an error", async () => {
  await assert.rejects(extract(call1, { provider: "nope" as any }), /unknown provider/);
});

test("resolveModels: flags beat env, defaults per provider, merge inherits, keys never cross providers", () => {
  const env = { CTS_PROVIDER: "openai-compatible", CTS_BASE_URL: "http://env/v1", CTS_MODEL: "m-env", CTS_API_KEY: "k", ANTHROPIC_API_KEY: "ak" };
  let r = resolveModels({ model: "m-flag" }, env);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.extract, { provider: "openai-compatible", model: "m-flag", baseUrl: "http://env/v1", apiKey: "k", jsonMode: undefined });
  assert.equal(r.merge, undefined);
  r = resolveModels({ mergeProvider: "anthropic" }, env);
  assert.deepEqual(r.merge, { provider: "anthropic", model: "claude-opus-5-5", baseUrl: undefined, apiKey: "ak", jsonMode: undefined });
  r = resolveModels({ provider: "claude-code" }, {});
  assert.deepEqual(r.errors, []);
  assert.equal(r.extract.model, "opus");
  assert.equal(r.extract.apiKey, undefined);
  r = resolveModels({ provider: "openai-compatible" }, {});
  assert.equal(r.errors.length, 2);
  assert.match(resolveModels({}, {}).errors[0], /ANTHROPIC_API_KEY/);
  assert.match(resolveModels({ provider: "x" }, {}).errors[0], /must be one of/);
});

// A fake `claude` binary: records its argv, cwd and whether ANTHROPIC_API_KEY reached it, then prints a result.
function fakeClaude(reply: unknown): { bin: string; log: string } {
  const dir = mkdtempSync(join(tmpdir(), "cts-fakeclaude-"));
  const log = join(dir, "log.json"); const bin = join(dir, "claude");
  writeFileSync(bin, `#!${process.execPath}
const fs = require("node:fs");
let input = ""; process.stdin.on("data", (d) => input += d); process.stdin.on("end", () => {
  fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), input,
    key: "ANTHROPIC_API_KEY" in process.env, base: "ANTHROPIC_BASE_URL" in process.env }));
  process.stdout.write(JSON.stringify(${JSON.stringify({ type: "result", is_error: false, result: "", structured_output: reply })}));
});
`);
  chmodSync(bin, 0o755);
  return { bin, log };
}

test("claude-code: runs claude -p isolated, without ANTHROPIC_API_KEY, and returns structured_output", async () => {
  const f = fakeClaude(good);
  const saved = { bin: process.env.CTS_CLAUDE_BIN, key: process.env.ANTHROPIC_API_KEY };
  process.env.CTS_CLAUDE_BIN = f.bin; process.env.ANTHROPIC_API_KEY = "must-not-leak";
  try {
    assert.deepEqual(await extract(call1, { provider: "claude-code" }), good);
  } finally {
    if (saved.bin === undefined) delete process.env.CTS_CLAUDE_BIN; else process.env.CTS_CLAUDE_BIN = saved.bin;
    if (saved.key === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = saved.key;
  }
  const seen = JSON.parse(readFileSync(f.log, "utf8"));
  assert.equal(seen.key, false, "ANTHROPIC_API_KEY must not reach claude -p");
  assert.equal(seen.base, false);
  for (const a of ["-p", "--json-schema", "--strict-mcp-config", "--disable-slash-commands"]) assert.ok(seen.argv.includes(a), a);
  assert.equal(seen.argv[seen.argv.indexOf("--tools") + 1], "");
  assert.equal(seen.argv[seen.argv.indexOf("--setting-sources") + 1], "");
  assert.equal(seen.argv[seen.argv.indexOf("--model") + 1], "opus");
  assert.match(seen.cwd, /cts-claude-/);
  assert.match(seen.input, /<transcript call_number="1">/);
});

const tsxLoader = import.meta.resolve("tsx");
function runCli(args: string[], env: Record<string, string | undefined>) {
  const cwd = mkdtempSync(join(tmpdir(), "cts-cli-"));
  const fullEnv: Record<string, string> = { ...process.env } as any;
  for (const k of ["ANTHROPIC_API_KEY", "CTS_MODEL", "CTS_PROVIDER", "CTS_BASE_URL", "CTS_API_KEY"]) delete fullEnv[k];
  for (const [k, v] of Object.entries(env)) if (v === undefined) delete fullEnv[k]; else fullEnv[k] = v;
  return new Promise<{ code: number; stdout: string; stderr: string; cwd: string }>((resolve) => {
    execFile(process.execPath, ["--import", tsxLoader, cli, ...args], { cwd, env: fullEnv }, (err: any, stdout, stderr) =>
      resolve({ code: err ? err.code : 0, stdout, stderr, cwd }));
  });
}

test("CLI: --provider openai-compatible runs without an Anthropic key and records the provider", async () => {
  reset([good]);
  const r = await runCli(["run", join(root, "samples/staged-call-01.txt"), "--out", "o", "--provider", "openai-compatible",
    "--base-url", oa.url, "--model", "student-8b"], {});
  assert.equal(r.code, 0, r.stderr);
  const checks = JSON.parse(readFileSync(join(r.cwd, "o/checks.json"), "utf8"));
  assert.equal(checks.provider, "openai-compatible");
  assert.equal(checks.model, "student-8b");
  assert.equal(oa.requests.length, 1);
});

test("CLI: CTS_PROVIDER=claude-code uses the claude binary", async () => {
  const f = fakeClaude(good);
  const r = await runCli(["run", join(root, "samples/staged-call-01.txt"), "--out", "o"], { CTS_PROVIDER: "claude-code", CTS_CLAUDE_BIN: f.bin });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(JSON.parse(readFileSync(join(r.cwd, "o/checks.json"), "utf8")).provider, "claude-code");
});

test("CLI: openai-compatible without a base URL is a usage error", async () => {
  const r = await runCli(["run", join(root, "samples/staged-call-01.txt"), "--provider", "openai-compatible", "--model", "x"], {});
  assert.equal(r.code, 64);
  assert.match(r.stderr, /base-url/);
});

test("prompt overrides: user templates, system file, retry text, merge untouched", async () => {
  const { userMessage } = await import("../src/extract.js");
  const t = "[00:01] Ana: hello there all";
  assert.equal(userMessage(t, undefined, null, 1, "native"), userMessage(t, undefined, null, 1));
  assert.equal(userMessage(t, undefined, null, 2, "training"), "Transcript (call 2):\n\n" + t);
  assert.equal(userMessage(t, "x failed", null, 1, "training"),
    "Transcript (call 1):\n\n" + t + "\n\nYour previous record failed these checks. Fix them:\nx failed");
  assert.equal(userMessage("$& $1", undefined, null, 1, "T{call_number}:{transcript}"), "T1:$& $1");
  assert.match(userMessage(t, undefined, { requirements: [] } as any, 2, "training"), /<previous_record>/);
  const { writeFileSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path"); const { tmpdir } = await import("node:os");
  const f = join(mkdtempSync(join(tmpdir(), "cts-")), "sys.txt"); writeFileSync(f, "SYS\n");
  const r = resolveModels({ provider: "claude-code", systemFile: f, userTemplate: "A\\n{transcript}", mergeProvider: "claude-code" }, {});
  assert.deepEqual(r.errors, []);
  assert.equal(r.extract.system, "SYS\n"); assert.equal(r.extract.userTemplate, "A\n{transcript}");
  assert.equal(r.merge?.system, undefined); assert.equal(r.merge?.userTemplate, undefined);
  assert.match(resolveModels({ provider: "claude-code", userTemplate: "nope" }, {}).errors[0], /user template/);
  assert.match(resolveModels({ provider: "claude-code", systemFile: "/nonexistent/x" }, {}).errors[0], /system file/);
});

test("openai-compatible: system override is sent verbatim in schema and prompt modes; training template", async () => {
  reset([good]);
  await extract(call1, { ...cfg(), system: "TRAINED SYSTEM", userTemplate: "training" });
  assert.equal(oa.requests[0].body.messages[0].content, "TRAINED SYSTEM");
  assert.equal(oa.requests[0].body.messages[1].content, "Transcript (call 1):\n\n" + call1);
  reset([good]);
  await extract(call1, { ...cfg(), system: "TRAINED SYSTEM", jsonMode: "prompt" });
  assert.equal(oa.requests[0].body.messages[0].content, "TRAINED SYSTEM");
});
