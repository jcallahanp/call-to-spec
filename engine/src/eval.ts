#!/usr/bin/env node
// Eval harness: run the pipeline on a set of calls with any provider and report pass rates.
//   npm run eval -- --provider claude-code --set samples
//   npm run eval -- --provider openai-compatible --base-url http://127.0.0.1:8080/v1 --model student --set path/to/test.jsonl
// Unit: records. One record = one call's output (call 1 is an extract step; each later call is a merge step).
// Per record: format valid on the first try (JSON that matches the schema), all checks passed on the first try, and all
// checks passed after the one retry with the failure list (the same loop as `call-to-spec run`).
// Sets (--set): "samples" (the 3 public sample runs), a .jsonl file, or a directory (*.txt [+ <name>.label.json], or *.jsonl).
// JSONL lines: {id, transcript} | {id, calls: [t1, t2, ...]} with optional label/gold record, and optional previous_record
// (a passed record for calls 1..n-1: only call n is then evaluated, as a merge step). spec-distill's data/*.jsonl
// ({id, transcript, label}) and data/test_adversarial/ (advNN.txt + advNN.label.json) load as-is.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { check } from "./checks.js";
import "./claude-code.js";
import { describe, MODEL_FLAGS, resolveModels, type ModelFlags } from "./config.js";
import { extract, type ProviderConfig } from "./extract.js";
import type { RecordV2, Transcripts } from "./types.js";

export interface EvalCase { id: string; calls: string[]; gold?: RecordV2 | null; previous?: RecordV2 | null }
export interface Attempt { format_valid: boolean; checks_passed: boolean; failures: string[]; error?: string; seconds: number }
export interface StepResult { case: string; call: number; kind: "extract" | "merge"; provider: string;
  attempts: Attempt[]; first_try: boolean; after_retry: boolean; skipped?: string; requirements?: number; gold_requirements?: number }
export interface Summary { unit: string; records: number; format_valid_first_try: number; passed_first_try: number;
  passed_after_retry: number; cases: number; cases_passed: number; by_kind: Record<string, { records: number; passed_first_try: number; passed_after_retry: number }> }

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const UNIT = "records (one record = one call's output: call 1 = extract, later calls = merge)";

function readJson(p: string): any { return JSON.parse(readFileSync(p, "utf8")); }

function fromLine(o: any, i: number, src: string): EvalCase {
  const calls: string[] = Array.isArray(o.calls) ? o.calls : typeof o.transcript === "string" ? [o.transcript] : [];
  if (!calls.length || calls.some((c) => typeof c !== "string")) throw new Error(`${src} line ${i + 1}: needs "transcript" or "calls"`);
  return { id: String(o.id ?? `${basename(src)}#${i + 1}`), calls, gold: o.label ?? o.gold ?? o.merged_record ?? null,
    previous: o.previous_record ?? null };
}

export function loadSet(set: string): EvalCase[] {
  if (set === "samples") {
    const runs: [string, string[]][] = [["larkspur-1", ["staged-call-01.txt"]], ["larkspur-1-2", ["staged-call-01.txt", "staged-call-02.txt"]],
      ["bramble-1", ["staged-call-03.txt"]]];
    return runs.map(([id, files]) => ({ id, calls: files.map((f) => readFileSync(join(ROOT, "samples", f), "utf8")),
      gold: readJson(join(ROOT, "samples/runs", id, "requirements.json")) }));
  }
  const p = resolve(set);
  if (!existsSync(p)) throw new Error(`set not found: ${set}`);
  const jsonl = (f: string) => readFileSync(f, "utf8").split("\n").filter((l) => l.trim()).map((l, i) => fromLine(JSON.parse(l), i, f));
  if (!statSync(p).isDirectory()) return jsonl(p);
  const names = readdirSync(p).sort();
  const txt = names.filter((n) => n.endsWith(".txt"));
  if (txt.length) return txt.map((n) => {
    const stem = n.replace(/\.txt$/, ""); const label = join(p, `${stem}.label.json`);
    return { id: stem, calls: [readFileSync(join(p, n), "utf8")], gold: existsSync(label) ? readJson(label) : null };
  });
  return names.filter((n) => n.endsWith(".jsonl")).flatMap((n) => jsonl(join(p, n)));
}

async function attempt(transcript: string, ts: Transcripts, cfg: ProviderConfig, previous: RecordV2 | null, n: number,
  feedback?: string): Promise<{ a: Attempt; record: RecordV2 | null }> {
  const t0 = Date.now(); const secs = () => Math.round((Date.now() - t0) / 100) / 10;
  try {
    const record = await extract(transcript, { ...cfg, feedback, previous, callNumber: n });
    const failures = check(record, ts);
    return { record, a: { format_valid: !failures.some((f) => f.startsWith("schema:")), checks_passed: !failures.length, failures, seconds: secs() } };
  } catch (e: any) {
    const error = String(e?.message ?? e);
    return { record: null, a: { format_valid: false, checks_passed: false, failures: [`output: ${error}`], error, seconds: secs() } };
  }
}

export async function evalCase(c: EvalCase, models: { extract: ProviderConfig; merge?: ProviderConfig },
  outDir?: string, log: (s: string) => void = () => {}): Promise<StepResult[]> {
  const ts: Transcripts = {}; const steps: StepResult[] = [];
  c.calls.forEach((t, i) => (ts[i + 1] = t));
  const start = c.previous ? c.calls.length : 1;
  let previous: RecordV2 | null = c.previous ?? null; let broken = "";
  for (let n = start; n <= c.calls.length; n++) {
    const kind = n > 1 ? "merge" : "extract";
    const cfg = n > 1 && models.merge ? models.merge : models.extract;
    const step: StepResult = { case: c.id, call: n, kind, provider: describe(cfg), attempts: [], first_try: false, after_retry: false };
    steps.push(step);
    if (broken) { step.skipped = broken; log(`${c.id} call ${n}: skipped (${broken})`); continue; }
    const view = Object.fromEntries(Object.entries(ts).filter(([k]) => +k <= n)) as Transcripts;
    let r = await attempt(c.calls[n - 1], view, cfg, previous, n);
    step.attempts.push(r.a); step.first_try = r.a.checks_passed;
    if (!r.a.checks_passed) {
      r = await attempt(c.calls[n - 1], view, cfg, previous, n, r.a.failures.map((f) => `- ${f}`).join("\n"));
      step.attempts.push(r.a);
    }
    step.after_retry = r.a.checks_passed;
    step.requirements = r.record?.requirements?.length;
    if (n === c.calls.length && c.gold) step.gold_requirements = c.gold.requirements?.length;
    log(`${c.id} call ${n} (${kind}): first try ${step.first_try ? "pass" : "fail"}${step.attempts.length > 1 ? `, after retry ${step.after_retry ? "pass" : "fail"}` : ""}`);
    if (outDir && r.record) writeFileSync(join(outDir, `${c.id}.call${n}.json`), JSON.stringify(r.record, null, 1) + "\n");
    if (!step.after_retry) broken = `call ${n} failed after the retry`;
    previous = r.record;
  }
  return steps;
}

export function summarize(steps: StepResult[]): Summary {
  const by_kind: Summary["by_kind"] = {};
  for (const s of steps) {
    const k = (by_kind[s.kind] ??= { records: 0, passed_first_try: 0, passed_after_retry: 0 });
    k.records++; k.passed_first_try += +s.first_try; k.passed_after_retry += +s.after_retry;
  }
  const cases = [...new Set(steps.map((s) => s.case))];
  return { unit: UNIT, records: steps.length,
    format_valid_first_try: steps.filter((s) => s.attempts[0]?.format_valid).length,
    passed_first_try: steps.filter((s) => s.first_try).length, passed_after_retry: steps.filter((s) => s.after_retry).length,
    cases: cases.length, cases_passed: cases.filter((c) => steps.filter((s) => s.case === c).every((s) => s.after_retry)).length, by_kind };
}

export function markdown(meta: any, sum: Summary, steps: StepResult[]): string {
  const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : "n/a");
  const L = [`# Eval report`, "", `- Set: ${meta.set} (${sum.cases} cases)`, `- Extract model: ${meta.extract}`,
    ...(meta.merge ? [`- Merge model: ${meta.merge}`] : []), `- Date: ${meta.finished_at}`, `- Unit: ${sum.unit}`, "",
    "## Summary", "", "| metric | passed/total | % |", "|---|---|---|",
    `| format valid, first try | ${sum.format_valid_first_try}/${sum.records} records | ${pct(sum.format_valid_first_try, sum.records)} |`,
    `| checks passed, first try | ${sum.passed_first_try}/${sum.records} records | ${pct(sum.passed_first_try, sum.records)} |`,
    `| checks passed after one retry | ${sum.passed_after_retry}/${sum.records} records | ${pct(sum.passed_after_retry, sum.records)} |`,
    `| cases fully passed | ${sum.cases_passed}/${sum.cases} cases | ${pct(sum.cases_passed, sum.cases)} |`, ""];
  for (const [k, v] of Object.entries(sum.by_kind))
    L.push(`- ${k}: first try ${v.passed_first_try}/${v.records} records, after retry ${v.passed_after_retry}/${v.records} records`);
  L.push("", "## Per record", "", "| case | call | first try | after retry | secs | reqs (gold) |", "|---|---|---|---|---|---|");
  for (const s of steps) L.push(`| ${s.case} | ${s.call} ${s.kind} | ${s.skipped ? "skipped" : s.first_try ? "pass" : "fail"} | ${s.after_retry ? "pass" : "fail"} | ` +
    `${s.attempts.map((a) => a.seconds).join(" + ") || "-"} | ${s.requirements ?? "-"}${s.gold_requirements !== undefined ? ` (${s.gold_requirements})` : ""} |`);
  const failed = steps.filter((s) => s.attempts.some((a) => !a.checks_passed));
  if (failed.length) {
    L.push("", "## Failures", "");
    for (const s of failed) s.attempts.forEach((a, i) => { if (!a.checks_passed)
      L.push(`- ${s.case} call ${s.call} attempt ${i + 1}: ${a.failures.slice(0, 5).join("; ")}${a.failures.length > 5 ? ` (+${a.failures.length - 5} more)` : ""}`); });
  }
  return L.join("\n") + "\n";
}

const USAGE = `npm run eval -- --set samples|<file.jsonl>|<dir> [--provider anthropic|openai-compatible|claude-code] [--model <id>]
  [--base-url <url>] [--json-mode auto|schema|prompt] [--merge-provider ...] [--merge-model ...] [--merge-base-url ...]
  [--system-file <path>] [--user-template native|training|<template>]
  [--out <dir>] [--limit <n>] [--ids a,b] [--jobs <n>]
Writes report.json, report.md and one <case>.call<n>.json per record to --out (default out/eval/<provider>-<timestamp>).`;

async function main(argv: string[]) {
  const flags: ModelFlags = {}; let set = "", out = "", limit = 0, jobs = 1; let ids: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = argv[i + 1];
    if (a === "-h" || a === "--help") { console.log(USAGE); return 0; }
    if (v === undefined) { console.error(`${a} needs a value\n${USAGE}`); return 64; }
    i++;
    if (a in MODEL_FLAGS) flags[MODEL_FLAGS[a]] = v;
    else if (a === "--set") set = v; else if (a === "--out") out = v; else if (a === "--limit") limit = +v;
    else if (a === "--jobs") jobs = Math.max(1, +v || 1); else if (a === "--ids") ids = v.split(",");
    else { console.error(`unknown option ${a}\n${USAGE}`); return 64; }
  }
  if (!set) { console.error(USAGE); return 64; }
  const models = resolveModels(flags);
  if (models.errors.length) { console.error(models.errors.join("\n")); return 64; }
  let cases = loadSet(set);
  if (ids.length) cases = cases.filter((c) => ids.includes(c.id));
  if (limit) cases = cases.slice(0, limit);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  out ||= join("out", "eval", `${models.extract.provider}-${stamp}`);
  mkdirSync(out, { recursive: true });
  const meta = { set, extract: describe(models.extract), merge: models.merge ? describe(models.merge) : null,
    anthropic_api_key_in_env: !!process.env.ANTHROPIC_API_KEY, started_at: new Date().toISOString(), finished_at: "" };
  console.error(`eval: ${cases.length} cases from ${set}; extract ${meta.extract}${meta.merge ? `; merge ${meta.merge}` : ""}; jobs ${jobs}`);
  const results: StepResult[][] = new Array(cases.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(jobs, cases.length) }, async () => {
    while (next < cases.length) { const i = next++; results[i] = await evalCase(cases[i], models, out, (s) => console.error(s)); }
  }));
  const steps = results.flat(); const sum = summarize(steps);
  meta.finished_at = new Date().toISOString();
  writeFileSync(join(out, "report.json"), JSON.stringify({ meta, summary: sum, steps }, null, 1) + "\n");
  writeFileSync(join(out, "report.md"), markdown(meta, sum, steps));
  console.log(JSON.stringify({ out, unit: sum.unit, format_valid_first_try: `${sum.format_valid_first_try}/${sum.records}`,
    passed_first_try: `${sum.passed_first_try}/${sum.records}`, passed_after_retry: `${sum.passed_after_retry}/${sum.records}`,
    cases_passed: `${sum.cases_passed}/${sum.cases}` }, null, 2));
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(`error: ${e?.message ?? e}`); process.exit(1); });
