// The precomputed sample runs shipped in samples/runs/ pass every check and render byte-identically.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { check } from "../src/checks.js";
import { questionsMd, specMd } from "../src/render.js";

const root = new URL("../../", import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), "utf8");
const runs: Record<string, string[]> = {
  "larkspur-1": ["staged-call-01.txt"],
  "larkspur-1-2": ["staged-call-01.txt", "staged-call-02.txt"],
  "bramble-1": ["staged-call-03.txt"],
};
for (const [id, calls] of Object.entries(runs)) {
  test(`sample run ${id} passes checks and renders identically`, () => {
    const record = JSON.parse(read(`samples/runs/${id}/requirements.json`));
    const ts = Object.fromEntries(calls.map((c, i) => [i + 1, read(`samples/${c}`)]));
    assert.deepEqual(check(record, ts), []);
    assert.equal(specMd(record), read(`samples/runs/${id}/SPEC.md`));
    assert.equal(questionsMd(record), read(`samples/runs/${id}/OPEN-QUESTIONS.md`));
  });
}
