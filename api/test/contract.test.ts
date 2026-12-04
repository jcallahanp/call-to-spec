// API contract tests. By default they call the Worker's fetch handler in-process (offline, no keys).
// To test a deployed Worker instead: BASE=https://<your-worker>.workers.dev npm test -w call-to-spec-api
// (the tests that need the fake model or fake GitHub are skipped then).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../src/worker.ts";
import { startFakeAnthropic, type FakeAnthropic } from "../../engine/test/fake-anthropic.ts";

const BASE = process.env.BASE;
const local = !BASE;
const root = new URL("../../", import.meta.url);
const rec = JSON.parse(readFileSync(new URL("fixtures/good-record.json", root), "utf8"));
const t1 = readFileSync(new URL("samples/staged-call-01.txt", root), "utf8");

const call = (path: string, init: RequestInit = {}) =>
  local ? worker.fetch(new Request("http://api.local" + path, init)) : fetch(BASE + path, init);
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  call(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

let fake: FakeAnthropic;
before(async () => { if (local) { fake = await startFakeAnthropic(); process.env.ANTHROPIC_BASE_URL = fake.url; } });
after(() => { if (local) fake.close(); });

test("GET / describes the API", async () => {
  const j: any = await (await call("/")).json();
  assert.equal(j.byok, true);
});
test("GET /v1/schema returns the JSON Schema", async () => {
  const j: any = await (await call("/v1/schema")).json();
  assert.equal(j.properties.schema_version.const, "2");
});
test("check passes the good record", async () =>
  assert.deepEqual(((await (await post("/v1/check", { record: rec, calls: [t1] })).json()) as any).failures, []));
test("check catches an invented quote", async () => {
  const b = structuredClone(rec); b.requirements[0].source.quote = "We process ten thousand orders an hour.";
  const f = ((await (await post("/v1/check", { record: b, calls: [t1] })).json()) as any).failures;
  assert.equal(f.length, 1); assert.match(f[0], /not found/);
});
test("render returns SPEC.md and OPEN-QUESTIONS.md", async () => {
  const j: any = await (await post("/v1/render", { record: rec })).json();
  assert.match(j.spec_md, /^# SPEC: Larkspur/); assert.match(j.questions_md, /^Subject: Follow-up questions/);
});
test("run needs a key", async () => assert.equal((await post("/v1/run", { calls: [t1] })).status, 401));
test("github endpoints need a token", async () => {
  for (const p of ["/v1/github/pr", "/v1/github/inbox", "/v1/github/archive"]) assert.equal((await post(p, {})).status, 401, p);
});
test("rejects empty calls", async () => assert.equal((await post("/v1/check", { record: rec, calls: [] })).status, 400));
test("rejects more than 6 calls", async () =>
  assert.equal((await post("/v1/check", { record: rec, calls: Array(7).fill(t1) })).status, 400));
test("rejects a non-JSON body", async () =>
  assert.equal((await call("/v1/check", { method: "POST", body: "not json" })).status, 400));
test("unknown path is 404", async () => assert.equal((await post("/nope", {})).status, 404));

test("run with a key returns a checked record and rendered docs (fake model)", { skip: !local }, async () => {
  fake.replies = [rec]; fake.requests = [];
  const res = await post("/v1/run", { calls: [t1], model: "my-model" }, { "x-anthropic-key": "test-key" });
  const j: any = await res.json();
  assert.equal(res.status, 200);
  assert.equal(j.passed, true);
  assert.deepEqual(j.failures, []);
  assert.match(j.spec_md, /^# SPEC: Larkspur/);
  assert.equal(fake.requests[0].key, "test-key");
  assert.equal(fake.requests[0].body.model, "my-model");
});

test("github/pr makes branch, commit and PR with the caller's token (fake GitHub)", { skip: !local }, async () => {
  const real = globalThis.fetch; const seen: { method: string; url: string; auth: string | null }[] = [];
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const url = String(input); const method = init.method ?? "GET";
    seen.push({ method, url, auth: new Headers(init.headers).get("authorization") });
    const path = url.replace("https://api.github.com/repos/acme/specs", "");
    const reply: Record<string, unknown> = {
      "GET ": { default_branch: "main" }, "GET /git/ref/heads/main": { object: { sha: "base" } },
      "GET /git/commits/base": { tree: { sha: "tree0" } }, "POST /git/trees": { sha: "tree1" },
      "POST /git/commits": { sha: "c1" }, "POST /git/refs": {}, "POST /pulls": { html_url: "https://github.com/acme/specs/pull/7", number: 7 },
    };
    const body = reply[`${method} ${path}`];
    return new Response(JSON.stringify(body ?? { message: "unexpected" }), { status: body ? 200 : 500 });
  }) as typeof fetch;
  try {
    const res = await post("/v1/github/pr", { repo: "acme/specs", branch: "spec/larkspur", title: "Spec: Larkspur", files: { "specs/larkspur/SPEC.md": "# SPEC" } },
      { "x-github-token": "gh-test" });
    assert.deepEqual(await res.json(), { url: "https://github.com/acme/specs/pull/7", number: 7 });
    assert.ok(seen.every((s) => s.url.startsWith("https://api.github.com/repos/acme/specs") && s.auth === "Bearer gh-test"));
  } finally { globalThis.fetch = real; }
});

test("github/archive only accepts inbox/<customer>/call-<n>.txt paths", async () => {
  const r = await post("/v1/github/archive", { repo: "acme/specs", files: ["../etc/passwd"] }, { "x-github-token": "gh-test" });
  assert.equal(r.status, 400);
});

test("GET / reports the engine version", async () => {
  const pkg = JSON.parse(readFileSync(new URL("engine/package.json", root), "utf8"));
  assert.equal(((await (await call("/")).json()) as any).version, pkg.version);
});
test("rejects a body over the size limit before parsing", async () => {
  const r = await call("/v1/check", { method: "POST", headers: { "content-type": "application/json", "content-length": "5000000" }, body: "{}" });
  assert.equal(r.status, 413);
});
test("render refuses a record that fails the schema, with the failures", async () => {
  const b = structuredClone(rec); b.requirements[0].priority = "critical";
  const r = await post("/v1/render", { record: b });
  const j: any = await r.json();
  assert.equal(r.status, 400);
  assert.match(j.failures[0], /^schema: requirements\/0\/priority/);
});
test("github endpoints reject bad repo, branch and base names", async () => {
  const h = { "x-github-token": "gh-test" };
  const files = { "SPEC.md": "x" };
  for (const repo of ["../x", "a/..", "a/b/c", "a"]) assert.equal((await post("/v1/github/inbox", { repo }, h)).status, 400, repo);
  assert.equal((await post("/v1/github/pr", { repo: "a/b", branch: "x/../y", title: "t", files }, h)).status, 400);
  assert.equal((await post("/v1/github/pr", { repo: "a/b", branch: "ok", base: "main..x", title: "t", files }, h)).status, 400);
  assert.equal((await post("/v1/github/pr", { repo: "a/b", branch: "ok", title: "t", files: { "../evil": "x" } }, h)).status, 400);
});
