// Deterministic checks. Mirrors python/pipeline/checks.py exactly (parity-tested).
import validate from "./validate.generated.js";
import type { RecordV2, Transcripts } from "./types.js";

const ID_RE: Record<string, RegExp> = {
  requirements: /^R-(SYS|DAT|VOL|SLA|SEC|ERR|CMP|USR|RPT|OTH)-\d+$/,
  constraints: /^C-\d+$/, assumptions: /^A-\d+$/, open_questions: /^Q-\d+$/,
};

export function norm(s: string): string {
  s = s.toLowerCase().replace(/’|‘/g, "'").replace(/“|”/g, '"');
  s = s.replace(/[^\p{L}\p{N}_\s']/gu, " ");
  return s.replace(/\s+/g, " ").trim();
}

const STAMP = /\b\d{1,2}:\d{2}(?::\d{2})?\b/g;

export function check(record: RecordV2, transcripts: Transcripts | string): string[] {
  const ts: Transcripts = typeof transcripts === "string" ? { 1: transcripts } : transcripts;
  const fails: string[] = [];
  if (!validate(record)) {
    return (validate.errors ?? []).map((e: any) => `schema: ${e.instancePath.replace(/^\//, "")}: ${e.message}`);
  }
  const norms: Record<number, string> = {}; const stamps: Record<number, Set<string>> = {};
  for (const [n, t] of Object.entries(ts)) { norms[+n] = norm(t); stamps[+n] = new Set(t.match(STAMP) ?? []); }
  for (const n of record.call.calls_merged)
    if (!(n in ts)) fails.push(`call.calls_merged lists call ${n} but no transcript for it was given`);

  const sources: [string, any][] = [
    ...record.requirements.map((r) => [r.id, r.source] as [string, any]),
    ...record.constraints.map((c) => [c.id, c.source] as [string, any]),
    ...record.conflicts.flatMap((c, i) => c.sources.map((s) => [`conflict ${i + 1}`, s] as [string, any])),
  ];
  for (const [rid, src] of sources) {
    const n = src.call_number;
    if (!(n in ts)) { fails.push(`${rid}: cites call ${n}, which was not given`); continue; }
    const q = norm(src.quote);
    if (q.length < 8) fails.push(`${rid}: quote too short to verify: ${JSON.stringify(src.quote)}`);
    else if (!norms[n].includes(q)) fails.push(`${rid}: quote not found in call ${n} transcript: ${JSON.stringify(src.quote)}`);
    if (!stamps[n].has(src.timestamp)) fails.push(`${rid}: timestamp ${JSON.stringify(src.timestamp)} not in call ${n} transcript`);
  }
  for (const [key, rx] of Object.entries(ID_RE)) {
    const ids: string[] = (record as any)[key].map((x: any) => x.id);
    for (const x of ids) if (!rx.test(x)) fails.push(`${key}: bad id ${JSON.stringify(x)}`);
    const dup = [...new Set(ids.filter((x, i) => ids.indexOf(x) !== i))].sort();
    if (dup.length) fails.push(`${key}: duplicate ids ${JSON.stringify(dup)}`);
  }
  for (const r of record.requirements)
    if (r.priority === "must" && !r.acceptance_criteria.length) fails.push(`${r.id}: must-have without acceptance criteria`);
  const reqIds = new Set(record.requirements.map((r) => r.id));
  const qTopics = new Set(record.open_questions.map((q) => q.topic));
  for (const [topic, cov] of Object.entries(record.topic_coverage)) {
    for (const rid of cov.requirement_ids) if (!reqIds.has(rid)) fails.push(`topic_coverage.${topic}: unknown requirement ${rid}`);
    if (cov.status !== "covered" && !qTopics.has(topic))
      fails.push(`topic_coverage.${topic} is ${cov.status} but no open question has topic ${JSON.stringify(topic)}`);
  }
  return fails;
}
