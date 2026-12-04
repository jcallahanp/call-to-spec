#!/usr/bin/env node
// call-to-spec command line. `run` calls the Anthropic API with your own key; `check` and `render` are offline.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { check } from "./checks.js";
import { DEFAULT_MODEL } from "./extract.js";
import { VERSION } from "./generated.js";
import { parseEnv } from "node:util";
import { run } from "./pipeline.js";
import { questionsMd, specMd } from "./render.js";
import type { RecordV2 } from "./types.js";

const USAGE = `call-to-spec ${VERSION}

Usage:
  call-to-spec run <call1.txt> [call2.txt ...] [--out <dir>] [--model <id>]
      Extract a requirements record from one or more call transcripts (oldest first),
      check it, retry once with the failures, and write requirements.json, checks.json,
      SPEC.md and OPEN-QUESTIONS.md to --out (default: out/<name of the last call>).
      Needs ANTHROPIC_API_KEY. Model: --model, else $CTS_MODEL, else ${DEFAULT_MODEL}.

  call-to-spec check <requirements.json> <call1.txt> [call2.txt ...]
      Run the deterministic checks on an existing record. Offline, no key needed.

  call-to-spec render <requirements.json> [--out <dir>]
      Write SPEC.md and OPEN-QUESTIONS.md for an existing record. Offline, no key needed.

Exit codes: 0 = all checks passed, 2 = checks failed (flag for human review), 64 = usage error, 1 = other error.
`;

function usage(msg?: string): never {
  if (msg) console.error(`error: ${msg}\n`);
  console.error(USAGE);
  process.exit(64);
}

function parse(argv: string[]) {
  const files: string[] = []; let out = ""; let model = "";
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--out" || a === "--model") {
      const v = argv[++i];
      if (!v) usage(`${a} needs a value`);
      if (a === "--out") out = v; else model = v;
    } else if (a.startsWith("--")) usage(`unknown option ${a}`);
    else files.push(a);
  }
  for (const f of files) if (!existsSync(f)) usage(`file not found: ${f}`);
  return { files, out, model };
}

const readRecord = (f: string): RecordV2 => {
  try { return JSON.parse(readFileSync(f, "utf8")); } catch (e: any) { usage(`${f} is not valid JSON: ${e.message}`); }
};

function writeDocs(dir: string, record: RecordV2) {
  writeFileSync(join(dir, "SPEC.md"), specMd(record));
  writeFileSync(join(dir, "OPEN-QUESTIONS.md"), questionsMd(record));
}

/** Reads only ANTHROPIC_API_KEY and CTS_MODEL from ./.env, and only if they are not already set. */
function loadDotEnv() {
  let text: string;
  try { text = readFileSync(".env", "utf8"); } catch { return; }
  const vars = parseEnv(text);
  for (const k of ["ANTHROPIC_API_KEY", "CTS_MODEL"]) if (!process.env[k] && vars[k]) process.env[k] = vars[k];
}

async function cmdRun(argv: string[]) {
  const { files, out: outArg, model: modelArg } = parse(argv);
  if (!files.length) usage("give at least one transcript file");
  loadDotEnv();
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) usage("set ANTHROPIC_API_KEY to your own Anthropic API key (or put it in a .env file)");
  const model = modelArg || process.env.CTS_MODEL || DEFAULT_MODEL;
  const out = outArg || join("out", basename(files[files.length - 1]).replace(/\.[^.]+$/, ""));
  mkdirSync(out, { recursive: true });
  console.error(`model ${model}; ${files.length} call(s); about 1-2 minutes per call`);
  const res = await run(files.map((f) => readFileSync(f, "utf8")), { apiKey, model },
    (s) => console.error(`call ${s.call} attempt ${s.attempt}: ${s.failures.length ? s.failures.length + " check(s) failed" : "all checks passed"} (${s.seconds}s)`));
  writeFileSync(join(out, "requirements.json"), JSON.stringify(res.record, null, 2) + "\n");
  writeFileSync(join(out, "checks.json"), JSON.stringify({ model, calls: files, passed: res.passed, attempts: res.log }, null, 2) + "\n");
  if (res.record && !res.failures.some((f) => f.startsWith("schema:"))) writeDocs(out, res.record);
  console.log(JSON.stringify({ out, passed: res.passed, failures: res.failures }, null, 2));
  return res.passed ? 0 : 2;
}

function cmdCheck(argv: string[]) {
  const { files } = parse(argv);
  if (files.length < 2) usage("check needs <requirements.json> and at least one transcript");
  const record = readRecord(files[0]);
  const ts = Object.fromEntries(files.slice(1).map((f, i) => [i + 1, readFileSync(f, "utf8")]));
  const failures = check(record, ts);
  console.log(JSON.stringify({ passed: !failures.length, failures }, null, 2));
  return failures.length ? 2 : 0;
}

function cmdRender(argv: string[]) {
  const { files, out } = parse(argv);
  if (files.length !== 1) usage("render needs exactly one <requirements.json>");
  const record = readRecord(files[0]);
  const dir = out || ".";
  mkdirSync(dir, { recursive: true });
  writeDocs(dir, record);
  console.log(JSON.stringify({ wrote: [join(dir, "SPEC.md"), join(dir, "OPEN-QUESTIONS.md")] }, null, 2));
  return 0;
}

const [cmd, ...rest] = process.argv.slice(2);
try {
  let code: number;
  if (!cmd || cmd === "-h" || cmd === "--help" || cmd === "help") { console.log(USAGE); code = 0; }
  else if (cmd === "--version" || cmd === "-v") { console.log(VERSION); code = 0; }
  else if (cmd === "run") code = await cmdRun(rest);
  else if (cmd === "check") code = cmdCheck(rest);
  else if (cmd === "render") code = cmdRender(rest);
  else code = usage(`unknown command ${cmd}`);
  process.exit(code);
} catch (e: any) {
  console.error(`error: ${e?.message ?? e}`);
  process.exit(1);
}
