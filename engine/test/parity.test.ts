import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { check } from "../src/checks.js";
import { questionsMd, specMd } from "../src/render.js";

const cases = JSON.parse(readFileSync(new URL("./py-parity.json", import.meta.url), "utf8"));
for (const c of cases) {
  test(`parity: ${c.name}`, () => {
    const ts = Object.fromEntries(Object.entries(c.transcripts).map(([k, v]) => [Number(k), v as string]));
    assert.deepEqual(check(c.record, ts), c.failures);
    if (c.spec !== null) { assert.equal(specMd(c.record), c.spec); assert.equal(questionsMd(c.record), c.questions); }
  });
}
test("cases include failures", () => assert.ok(cases.filter((c: any) => c.failures.length).length >= 7));
test("parseTranscript drops # lines and joins continuation lines (same as Python)", async () => {
  const { parseTranscript } = await import("../src/checks.js");
  const p = parseTranscript("# note\n[00:00:01] A: one two\nthree four\n[00:00:09] B: five");
  assert.deepEqual(p.lines, [{ ts: "00:00:01", speaker: "A", text: "one two three four" }, { ts: "00:00:09", speaker: "B", text: "five" }]);
  assert.ok(!p.body.includes("note"));
});
