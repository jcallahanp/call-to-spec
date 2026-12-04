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
