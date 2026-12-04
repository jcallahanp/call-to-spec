// Approved spec -> build kick-off. Writes BUILD-INSTRUCTIONS.md from the approved record and opens a pull request in a
// builds repo, where a coding agent (e.g. a GitHub Action) turns it into a build plan.
//
// The builds repo gets instructions only: no customer or people's names, no phone numbers, no quotes, no transcript
// text, no transcript timestamps. The customer is an opaque id (cust-<HMAC of the slug>). Model-written text is not
// trusted: names, numbers and times are redacted; any field that shares 6+ consecutive words with a transcript is
// paraphrased (and masked if it still overlaps); a final gate over the whole file fails closed.
import { DEFAULT_MODEL, type RecordV2 } from "call-to-spec";
import { CallsError, hmac, need, store, type Env } from "./calls.js";
import { githubPr } from "./github.js";
import { json as getJson, putJson } from "./store.js";

// ---------- de-identification ----------
const WORD = /[A-Za-z0-9]+(?:'[A-Za-z]+)?/g;
const N = 6;                       // shared run of words that counts as transcript text
const MASK = "[…]";
const TOKEN = /\[…\]|[A-Za-z0-9]+(?:'[A-Za-z]+)?/g;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const PHONE = [/\+\d{8,15}\b/g, /(?<![\d-])(?:\+?1[ .-]?)?(?:\(\d{3}\)|\d{3})[ .-]?\d{3}[ .-]?\d{4}(?![\d-])/g, /(?<![\d-])\d{3}[.-]\d{4}(?![\d-])/g];
const TIME = /\b\d{1,2}:\d{2}:\d{2}\b/g;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
// Words of a company name that are not names on their own.
const STOP = new Set("the and of for inc llc ltd co corp company group".split(" "));

/** Utterance text of each transcript line ("[hh:mm:ss] Name: text"). */
export function utterances(transcript: string): string[] {
  return transcript.split("\n").map((l) => l.match(/^\[\d{1,2}:\d{2}:\d{2}\]\s*[^:]{1,80}:\s*(.+)$/)?.[1] ?? "").filter((t) => t.trim());
}

export interface Who { text: string; as: string }

export class Deidentifier {
  private phrases: [RegExp, string][] = [];
  private grams = new Set<string>();
  private short = new Map<number, Set<string>>();  // whole utterances of 4-5 words

  /** people/phrases: replaced case-insensitively as a whole; single name tokens (capitalised) case-sensitively. */
  constructor(who: Who[], transcripts: string[]) {
    const seen = new Set<string>();
    const add = (text: string, as: string, caseSensitive: boolean) => {
      const t = text.trim(); if (t.length < 2 || seen.has(t.toLowerCase() + caseSensitive)) return;
      seen.add(t.toLowerCase() + caseSensitive);
      const body = t.split(/[\s-]+/).map(esc).join("[\\s-]+");
      this.phrases.push([new RegExp(`(?<![A-Za-z0-9])${body}(?![A-Za-z0-9])`, caseSensitive ? "g" : "gi"), as]);
    };
    for (const w of who) add(w.text, w.as, false);
    for (const w of who) for (const tok of w.text.split(/[\s-]+/).map((t) => t.replace(/'s$|[^A-Za-z0-9']/g, "")))
      if (tok.length >= 2 && /[A-Za-z]/.test(tok) && !STOP.has(tok.toLowerCase())) add(tok[0].toUpperCase() + tok.slice(1), w.as, true);
    this.phrases.sort((a, b) => b[0].source.length - a[0].source.length);  // full names before single tokens
    for (const t of transcripts) for (const u of utterances(t)) {
      const ws = (u.match(WORD) ?? []).map((w) => w.toLowerCase());
      if (ws.length >= 4 && ws.length < N) { const set = this.short.get(ws.length) ?? new Set(); set.add(ws.join(" ")); this.short.set(ws.length, set); }
      for (let i = 0; i + N <= ws.length; i++) this.grams.add(ws.slice(i, i + N).join(" "));
    }
  }

  /** Names, phone numbers and transcript times out. */
  redact(s: string): string {
    let out = s;
    for (const [re, as] of this.phrases) out = out.replace(re, as);
    for (const re of PHONE) out = out.replace(re, (m) => (DATE.test(m) ? m : "[number removed]"));
    return out.replace(TIME, "[time]");
  }

  /** Character spans of s that repeat transcript words (N+ words in a row, or a whole short utterance). */
  overlaps(s: string): [number, number][] {
    // A mask breaks the word sequence, so words on either side of it never join into a new match.
    const toks = [...s.matchAll(TOKEN)].map((m) => ({ w: m[0] === MASK ? "\u0000" : m[0].toLowerCase(), a: m.index!, b: m.index! + m[0].length }));
    const hit = new Array(toks.length).fill(false);
    const mark = (n: number, set: Set<string>) => {
      for (let i = 0; i + n <= toks.length; i++) if (set.has(toks.slice(i, i + n).map((t) => t.w).join(" "))) hit.fill(true, i, i + n);
    };
    mark(N, this.grams);
    for (const [n, set] of this.short) mark(n, set);
    const spans: [number, number][] = [];
    for (let i = 0; i < toks.length; i++) if (hit[i]) {
      let j = i; while (j + 1 < toks.length && hit[j + 1]) j++;
      spans.push([toks[i].a, toks[j].b]); i = j;
    }
    return spans;
  }

  mask(s: string): string {
    let out = s;
    for (const [a, b] of this.overlaps(s).reverse()) out = out.slice(0, a) + MASK + out.slice(b);
    return out;
  }

  /** What is still wrong with a finished text (kinds only, never the matched content). */
  problems(s: string): string[] {
    const p = new Set<string>();
    for (const [re] of this.phrases) { re.lastIndex = 0; if (re.test(s)) p.add("name"); }
    for (const re of PHONE) for (const m of s.match(re) ?? []) if (!DATE.test(m)) p.add("phone number");
    if (new RegExp(TIME.source).test(s)) p.add("timestamp");
    if (this.overlaps(s).length) p.add("transcript text");
    return [...p];
  }
}

export type Paraphrase = (fields: Record<string, string>) => Promise<Record<string, string>>;

/** Model paraphrase of the fields that repeat transcript words (one small call). */
export function modelParaphrase(env: Env): Paraphrase | undefined {
  if (!env.ANTHROPIC_API_KEY) return undefined;
  return async (fields) => {
    const keys = Object.keys(fields);
    const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST",
      headers: { "x-api-key": env.ANTHROPIC_API_KEY!, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: env.MODEL ?? DEFAULT_MODEL, max_tokens: 8000,
        system: "You rewrite requirement texts for a build team. Keep every fact, number and system name. Use your own words: " +
          "never copy 5 or more consecutive words from the original wording. No names of people or companies, no phone numbers, no times of day like 00:00:14.",
        output_config: { format: { type: "json_schema", schema: { type: "object", additionalProperties: false, required: keys,
          properties: Object.fromEntries(keys.map((k) => [k, { type: "string" }])) } } },
        messages: [{ role: "user", content: `Rewrite each value. Return the same keys.\n\n${JSON.stringify(fields, null, 1)}` }] }) });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) throw new CallsError(502, `paraphrase: model ${r.status}`);
    const text = (j.content ?? []).find((b: any) => b.type === "text")?.text;
    const out = JSON.parse(text);
    return Object.fromEntries(keys.map((k) => [k, typeof out?.[k] === "string" ? out[k] : fields[k]]));
  };
}

// ---------- BUILD-INSTRUCTIONS.md ----------
export async function customerId(secret: string, slug: string): Promise<string> {
  const mac = new Uint8Array(await hmac("SHA-256", secret, `customer:${slug}`));
  return "cust-" + [...mac.slice(0, 5)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export interface Instructions { customer_id: string; markdown: string; paraphrased: number; masked: number }

export async function buildInstructions(o: { record: RecordV2; transcripts: string[]; who: Who[]; customerId: string; approvedAt: string;
  paraphrase?: Paraphrase }): Promise<Instructions> {
  const rec = o.record;
  const d = new Deidentifier(o.who, o.transcripts);
  // Every free-text field that goes to the repo, keyed so a paraphrase can be put back.
  const f: Record<string, string> = { summary: rec.summary ?? "" };
  rec.requirements.forEach((r, i) => { f[`r${i}`] = r.statement; r.acceptance_criteria.forEach((a, j) => (f[`r${i}a${j}`] = a)); });
  rec.constraints.forEach((c, i) => (f[`c${i}`] = c.statement));
  rec.assumptions.forEach((a, i) => { f[`a${i}`] = a.statement; f[`a${i}r`] = a.risk_if_wrong; });
  rec.open_questions.forEach((q, i) => { f[`q${i}`] = q.question; f[`q${i}w`] = q.why_it_matters; });
  (rec.conflicts ?? []).forEach((c, i) => (f[`x${i}`] = c.description));
  for (const k of Object.keys(f)) f[k] = d.redact(f[k]);
  const over = Object.fromEntries(Object.entries(f).filter(([, v]) => d.overlaps(v).length));
  let paraphrased = 0, masked = 0;
  if (Object.keys(over).length && o.paraphrase) {
    const p = await o.paraphrase(over).catch(() => ({} as Record<string, string>));
    for (const [k, v] of Object.entries(p)) if (k in over && v.trim()) { f[k] = d.redact(v); paraphrased++; }
  }
  for (const k of Object.keys(f)) if (d.overlaps(f[k]).length) { f[k] = d.mask(f[k]); masked++; }

  const line = (s: string) => s.replace(/\s*\n\s*/g, " ").trim();
  const cov = Object.entries(rec.topic_coverage ?? {}) as [string, { status: string; requirement_ids: string[] }][];
  const md = [
    `# Build instructions: ${o.customerId}`,
    "",
    `Approved spec, ${o.approvedAt.slice(0, 10)}. ${rec.requirements.length} requirement(s) from ${rec.call?.calls_merged?.length ?? 1} call(s).`,
    "Build target: a Boomi integration process. This step is design only: write the plan, deploy nothing.",
    "",
    "## Business problem",
    line(f.summary),
    "",
    "## Requirements",
    ...rec.requirements.flatMap((r, i) => [
      `### ${r.id} (${r.priority}, ${r.type.replace("_", "-")}, ${r.topic}, ${r.status})`,
      line(f[`r${i}`]),
      "",
      "Acceptance criteria:",
      ...r.acceptance_criteria.map((_, j) => `- ${line(f[`r${i}a${j}`])}`),
      "",
    ]),
    "## Constraints",
    ...(rec.constraints.length ? rec.constraints.map((c, i) => `- ${c.id} (${c.category}): ${line(f[`c${i}`])}`) : ["- none stated"]),
    "",
    "## Assumptions",
    ...(rec.assumptions.length ? rec.assumptions.map((a, i) => `- ${a.id}: ${line(f[`a${i}`])} Risk if wrong: ${line(f[`a${i}r`])}`) : ["- none"]),
    "",
    "## Unresolved (open questions)",
    "Do not guess these. Design so each can be answered later; list where each answer plugs in.",
    "",
    ...(rec.open_questions.length ? rec.open_questions.map((q, i) => `- ${q.id} (${q.topic}): ${line(f[`q${i}`])} Why it matters: ${line(f[`q${i}w`])}`) : ["- none"]),
    ...((rec.conflicts ?? []).length ? ["", "## Conflicts between calls", ...(rec.conflicts ?? []).map((_, i) => `- ${line(f[`x${i}`])}`)] : []),
    "",
    "## Topic coverage",
    "| Topic | Status | Requirements |",
    "|---|---|---|",
    ...cov.map(([t, c]) => `| ${t} | ${c.status} | ${(c.requirement_ids ?? []).join(", ") || "-"} |`),
    "",
    "## Privacy",
    "Generated from an approved private record. It holds no names, phone numbers, quotes, transcript text or call timestamps; " +
      "the customer is an opaque id. Keep it that way: never add customer data to this repo.",
    "",
  ].join("\n");
  const bad = d.problems(md);
  if (bad.length) throw new CallsError(500, `build instructions failed the privacy gate (${bad.join(", ")}); nothing was sent`);
  return { customer_id: o.customerId, markdown: md, paraphrased, masked };
}

// ---------- kick-off ----------
export const BUILD_AUTHOR = { name: "call-to-spec", email: "call-to-spec@users.noreply.github.com" };

export interface BuildRef { url: string; number: number; branch: string; customer_id: string; at: string }

/** Open the build PR for an approved review (idempotent: a second call returns the first PR). */
export async function startBuild(env: Env, id: string): Promise<BuildRef & { existing: boolean }> {
  need(env.BUILDS_REPO && env.BUILDS_GITHUB_TOKEN, "BUILDS_REPO, BUILDS_GITHUB_TOKEN");
  need(env.REVIEW_SECRET, "REVIEW_SECRET");
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) throw new CallsError(400, "review_id required");
  const s = store(env);
  const rv = await getJson<any>(s, `reviews/${id}.json`);
  if (!rv) throw new CallsError(404, "unknown review");
  if (!rv.approved_at) throw new CallsError(409, "review is not approved");
  if (rv.build?.url) return { ...rv.build, existing: true };
  if (!rv.record) throw new CallsError(409, "review has no record");
  const transcripts: string[] = [];
  for (const sid of rv.call_sids as string[]) { const t = await s.text(`transcripts/${sid}.txt`); if (t) transcripts.push(t); }
  const rec = rv.record as RecordV2;
  const who: Who[] = [
    ...(rec.call?.participants ?? []).map((p) => ({ text: p.name, as: p.side === "vendor" ? "the vendor" : "the customer" })),
    { text: String(rv.customer_name ?? ""), as: "the customer" },
    { text: String(rv.customer ?? "").replace(/-/g, " "), as: "the customer" },
    ...(env.OWNER_NAME ? [{ text: env.OWNER_NAME, as: "the vendor" }] : []),
    // The model's company name, without "(...)" remarks; "Not stated" and the like are skipped.
    { text: String(rec.call?.customer ?? "").replace(/\(.*?\)/g, "").trim(), as: "the customer" },
  ].filter((w) => w.text.trim() && !/^(customer|owner|unknown|n\/a|none|not stated|not given)\b/i.test(w.text.trim()));
  const cust = await customerId(env.REVIEW_SECRET!, rv.customer);
  try {
    const ins = await buildInstructions({ record: rec, transcripts, who, customerId: cust, approvedAt: rv.approved_at, paraphrase: modelParaphrase(env) });
    const date = String(rv.approved_at).slice(0, 10);
    let pr: { url: string; number: number } | null = null, branch = "";
    for (let n = 1; !pr; n++) {
      branch = `build/${cust}-${date}${n > 1 ? `-${n}` : ""}`;
      try {
        pr = await githubPr({ repo: env.BUILDS_REPO, base: env.BUILDS_BASE, branch, title: `Build: ${cust} (${date})`,
          body: `Approved spec for \`${cust}\`. The build-plan workflow reads \`builds/${cust}/BUILD-INSTRUCTIONS.md\` and commits ` +
            `\`builds/${cust}/BUILD-PLAN.md\` to this pull request. Design only: nothing is deployed.`,
          files: { [`builds/${cust}/BUILD-INSTRUCTIONS.md`]: ins.markdown } }, env.BUILDS_GITHUB_TOKEN!, BUILD_AUTHOR);
      } catch (e: any) {
        if (e?.gh === 422 && /exist/i.test(String(e.message)) && n < 5) continue;  // branch taken (e.g. a second approval that day)
        throw e;
      }
    }
    rv.build = { url: pr.url, number: pr.number, branch, customer_id: cust, at: new Date().toISOString() } satisfies BuildRef;
    delete rv.build_error;
    await putJson(s, `reviews/${id}.json`, rv);
    return { ...rv.build, existing: false };
  } catch (e: any) {
    rv.build_error = String(e?.message ?? e).slice(0, 200);
    await putJson(s, `reviews/${id}.json`, rv);
    throw e;
  }
}

/** Called once when a review is approved: hand the event to the orchestrator, or open the PR right away. */
export async function onApproved(env: Env, id: string): Promise<void> {
  if (env.APPROVAL_WEBHOOK_URL) {
    const auth = env.APPROVAL_WEBHOOK_AUTH ?? env.RECORDING_WEBHOOK_AUTH;
    const r = await fetch(env.APPROVAL_WEBHOOK_URL, { method: "POST", body: JSON.stringify({ event: "approved", review_id: id }),
      headers: { "content-type": "application/json", ...(auth ? { authorization: auth } : {}) } });
    await r.body?.cancel();
    return;
  }
  if (env.BUILDS_REPO && env.BUILDS_GITHUB_TOKEN) await startBuild(env, id);
}
