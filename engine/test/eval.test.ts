// Eval harness, offline: the fake OpenAI-compatible server plays the model.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { evalCase, loadSet, markdown, summarize, UNIT } from "../src/eval.js";
import { startFakeOpenAI, type FakeOpenAI } from "./fake-openai.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (p: string) => readFileSync(join(root, p), "utf8");
const good = JSON.parse(read("fixtures/good-record.json"));
const merged = JSON.parse(read("samples/runs/larkspur-1-2/requirements.json"));
const bad = structuredClone(good); bad.requirements[0].source.quote = "We process ten thousand orders an hour.";

let oa: FakeOpenAI;
before(async () => { oa = await startFakeOpenAI(); });
after(() => oa.close());
const models = () => ({ extract: { provider: "openai-compatible" as const, baseUrl: oa.url, model: "m" } });

test("loadSet: samples, a txt+label directory, and JSONL (single, multi-call, previous_record)", () => {
  const s = loadSet("samples");
  assert.deepEqual(s.map((c) => [c.id, c.calls.length]), [["larkspur-1", 1], ["larkspur-1-2", 2], ["bramble-1", 1]]);
  const dir = mkdtempSync(join(tmpdir(), "cts-set-"));
  writeFileSync(join(dir, "adv01.txt"), read("samples/staged-call-01.txt"));
  writeFileSync(join(dir, "adv01.label.json"), JSON.stringify(good));
  const d = loadSet(dir);
  assert.equal(d[0].id, "adv01"); assert.deepEqual(d[0].gold, good);
  const f = join(dir, "x.jsonl");
  writeFileSync(f, [{ id: "a", transcript: "t", label: good }, { id: "b", calls: ["t1", "t2"], previous_record: good }].map((o) => JSON.stringify(o)).join("\n"));
  const j = loadSet(f);
  assert.deepEqual(j.map((c) => [c.id, c.calls.length, !!c.previous]), [["a", 1, false], ["b", 2, true]]);
});

test("evalCase + summarize: first try, after retry, merge steps, skipped steps; unit stated", async () => {
  const [l1, l12] = loadSet("samples");
  oa.replies = [bad, good]; oa.requests = [];
  const a = await evalCase(l1, models());
  assert.equal(a[0].first_try, false); assert.equal(a[0].after_retry, true); assert.equal(a[0].attempts.length, 2);
  oa.replies = [good, merged]; oa.requests = [];
  const b = await evalCase(l12, models());
  assert.deepEqual(b.map((s) => [s.kind, s.first_try]), [["extract", true], ["merge", true]]);
  oa.replies = ["not json"]; oa.requests = [];
  const c = await evalCase(l12, models());
  assert.equal(c[0].attempts[0].format_valid, false); assert.equal(c[1].skipped, "call 1 failed after the retry");
  const sum = summarize([...a, ...b, ...c]);
  assert.equal(sum.unit, UNIT); assert.match(sum.unit, /one record = one call's output/);
  assert.deepEqual([sum.records, sum.format_valid_first_try, sum.passed_first_try, sum.passed_after_retry, sum.cases, sum.cases_passed], [5, 3, 2, 3, 2, 1]);
  const md = markdown({ set: "samples", extract: "x", finished_at: "now" }, sum, [...a, ...b, ...c]);
  assert.match(md, /checks passed, first try \| 2\/5 records/);
});

test("evalCase with previous_record evaluates only the merge step", async () => {
  oa.replies = [merged]; oa.requests = [];
  const s = await evalCase({ id: "m", calls: [read("samples/staged-call-01.txt"), read("samples/staged-call-02.txt")], previous: good }, models());
  assert.equal(s.length, 1); assert.equal(s[0].kind, "merge"); assert.equal(s[0].first_try, true);
  assert.match(oa.requests[0].body.messages[1].content, /<previous_record>/);
});
