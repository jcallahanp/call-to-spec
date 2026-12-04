// End-to-end CLI tests, offline. A local HTTP server stands in for the Anthropic Messages API
// (ANTHROPIC_BASE_URL points the SDK at it), so the full run -> check -> retry -> write path is exercised
// without a real key or any cost.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { specMd } from "../src/render.js";
import { startFakeAnthropic, type FakeAnthropic } from "./fake-anthropic.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const cli = join(root, "engine/src/cli.ts");
const call1 = join(root, "samples/staged-call-01.txt");
const good = JSON.parse(readFileSync(join(root, "fixtures/good-record.json"), "utf8"));
const bad = structuredClone(good);
bad.requirements[0].source.quote = "We process ten thousand orders an hour.";

let fake: FakeAnthropic;
before(async () => { fake = await startFakeAnthropic(); });
after(() => fake.close());
const tsxLoader = import.meta.resolve("tsx");

function runCli(args: string[], env: Record<string, string | undefined> = {}, dotenv?: string) {
  const cwd = mkdtempSync(join(tmpdir(), "cts-cli-"));
  if (dotenv !== undefined) writeFileSync(join(cwd, ".env"), dotenv);
  const fullEnv: Record<string, string> = { ...process.env, ANTHROPIC_BASE_URL: fake.url, ANTHROPIC_API_KEY: "test-key", CTS_MODEL: "" } as any;
  for (const [k, v] of Object.entries(env)) if (v === undefined) delete fullEnv[k]; else fullEnv[k] = v;
  return new Promise<{ code: number; stdout: string; stderr: string; cwd: string }>((resolve) => {
    execFile(process.execPath, ["--import", tsxLoader, cli, ...args], { cwd, env: fullEnv }, (err: any, stdout, stderr) =>
      resolve({ code: err ? err.code : 0, stdout, stderr, cwd }));
  });
}

test("run: good record on first attempt writes all four files and exits 0", async () => {
  fake.replies = [good]; fake.requests = [];
  const r = await runCli(["run", call1, "--out", "o"]);
  assert.equal(r.code, 0, r.stderr);
  for (const f of ["requirements.json", "checks.json", "SPEC.md", "OPEN-QUESTIONS.md"]) assert.ok(existsSync(join(r.cwd, "o", f)), f);
  assert.equal(readFileSync(join(r.cwd, "o/SPEC.md"), "utf8"), specMd(good));
  assert.equal(fake.requests.length, 1);
  assert.equal(fake.requests[0].url, "/v1/messages");
  assert.equal(fake.requests[0].key, "test-key");
  assert.equal(fake.requests[0].body.model, "claude-opus-5-5");
  assert.match(fake.requests[0].body.messages[0].content, /<transcript call_number="1">/);
});

test("run: a failed check is sent back once, then the fixed record passes", async () => {
  fake.replies = [bad, good]; fake.requests = [];
  const r = await runCli(["run", call1, "--out", "o"]);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(fake.requests.length, 2);
  assert.match(fake.requests[1].body.messages[0].content, /failed these checks[\s\S]*quote not found/);
  const checks = JSON.parse(readFileSync(join(r.cwd, "o/checks.json"), "utf8"));
  assert.equal(checks.passed, true);
  assert.equal(checks.attempts.length, 2);
});

test("run: still failing after the retry exits 2 and is flagged, files still written", async () => {
  fake.replies = [bad]; fake.requests = [];
  const r = await runCli(["run", call1, "--out", "o"]);
  assert.equal(r.code, 2);
  assert.equal(fake.requests.length, 2);
  const checks = JSON.parse(readFileSync(join(r.cwd, "o/checks.json"), "utf8"));
  assert.equal(checks.passed, false);
  assert.ok(existsSync(join(r.cwd, "o/SPEC.md")));
});

test("run: --model beats CTS_MODEL, CTS_MODEL beats the default", async () => {
  fake.replies = [good]; fake.requests = [];
  await runCli(["run", call1, "--out", "o", "--model", "model-from-flag"], { CTS_MODEL: "model-from-env" });
  await runCli(["run", call1, "--out", "o"], { CTS_MODEL: "model-from-env" });
  assert.deepEqual(fake.requests.map((q) => q.body.model), ["model-from-flag", "model-from-env"]);
});

test("run: no key is a usage error and makes no request", async () => {
  fake.requests = [];
  const r = await runCli(["run", call1], { ANTHROPIC_API_KEY: undefined });
  assert.equal(r.code, 64);
  assert.match(r.stderr, /ANTHROPIC_API_KEY/);
  assert.equal(fake.requests.length, 0);
});

test("check: offline, passes the sample run and fails a tampered one", async () => {
  const ok = await runCli(["check", join(root, "samples/runs/larkspur-1/requirements.json"), call1]);
  assert.equal(ok.code, 0, ok.stdout + ok.stderr);
  assert.deepEqual(JSON.parse(ok.stdout), { passed: true, failures: [] });
  const merged = await runCli(["check", join(root, "fixtures/merged-01-02.json"), call1]);
  assert.equal(merged.code, 2);
  assert.match(merged.stdout, /no transcript for it was given/);
});

test("render: offline, writes SPEC.md identical to the shipped sample", async () => {
  const r = await runCli(["render", join(root, "samples/runs/larkspur-1/requirements.json"), "--out", "o"]);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(readFileSync(join(r.cwd, "o/SPEC.md"), "utf8"), readFileSync(join(root, "samples/runs/larkspur-1/SPEC.md"), "utf8"));
});

test("unknown command is a usage error", async () => {
  const r = await runCli(["frobnicate"]);
  assert.equal(r.code, 64);
});

test("run: .env supplies ANTHROPIC_API_KEY and CTS_MODEL only", async () => {
  fake.replies = [good]; fake.requests = [];
  const r = await runCli(["run", call1, "--out", "o"], { ANTHROPIC_API_KEY: undefined, CTS_MODEL: undefined },
    "ANTHROPIC_API_KEY=key-from-dotenv\nCTS_MODEL=model-from-dotenv\nANTHROPIC_BASE_URL=http://127.0.0.1:9\n");
  assert.equal(r.code, 0, r.stderr);
  assert.equal(fake.requests.length, 1, "request went to the fake, so ANTHROPIC_BASE_URL in .env was ignored");
  assert.equal(fake.requests[0].key, "key-from-dotenv");
  assert.equal(fake.requests[0].body.model, "model-from-dotenv");
});

test("run: a refusal is reported with its category and exit code 1", async () => {
  fake.replies = [{ __stop: "refusal", __category: "cyber" }]; fake.requests = [];
  const r = await runCli(["run", call1, "--out", "o"]);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /refused the request \(category: cyber\)/);
});

test("--version prints the package version", async () => {
  const pkg = JSON.parse(readFileSync(join(root, "engine/package.json"), "utf8"));
  const r = await runCli(["--version"]);
  assert.equal(r.stdout.trim(), pkg.version);
});
