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

// A transcript line: "[00:01:22] Speaker Name: text" (brackets optional). Lines starting with "#" are notes.
const LINE_RE = /^\s*\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s+([^:]+?)\s*:\s*(.*)$/;

export interface TranscriptLine { ts: string; speaker: string; text: string }

/** Drops "#" lines; a non-empty line without a timestamp continues the previous utterance. */
export function parseTranscript(text: string): { body: string; lines: TranscriptLine[] } {
  const body: string[] = []; const lines: TranscriptLine[] = [];
  for (const raw of text.split(/\r?\n/)) {
    if (raw.trimStart().startsWith("#")) continue;
    body.push(raw);
    const m = LINE_RE.exec(raw);
    if (m) lines.push({ ts: m[1], speaker: m[2].trim(), text: m[3] });
    else if (raw.trim() && lines.length) lines[lines.length - 1].text += " " + raw.trim();
  }
  return { body: body.join("\n"), lines };
}

export function check(record: RecordV2, transcripts: Transcripts | string): string[] {
  const ts: Transcripts = typeof transcripts === "string" ? { 1: transcripts } : transcripts;
  const fails: string[] = [];
  if (!validate(record)) {
    return (validate.errors ?? []).map((e: any) => `schema: ${e.instancePath.replace(/^\//, "")}: ${e.message}`);
  }
  const parsed: Record<number, ReturnType<typeof parseTranscript>> = {};
  const norms: Record<number, string> = {}; const stamps: Record<number, Set<string>> = {};
  for (const [n, t] of Object.entries(ts)) {
    parsed[+n] = parseTranscript(t); norms[+n] = norm(parsed[+n].body); stamps[+n] = new Set(parsed[+n].lines.map((l) => l.ts));
  }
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
    let quoteOk = false;
    if (q.length < 8) fails.push(`${rid}: quote too short to verify: ${JSON.stringify(src.quote)}`);
    else if (!norms[n].includes(q)) fails.push(`${rid}: quote not found in call ${n} transcript: ${JSON.stringify(src.quote)}`);
    else quoteOk = true;
    const stamp: string = src.timestamp;
    if (!stamps[n].has(stamp)) { fails.push(`${rid}: timestamp ${JSON.stringify(stamp)} not in call ${n} transcript`); continue; }
    if (!quoteOk) continue;
    const bySpeaker = parsed[n].lines.filter((l) => l.ts === stamp && norm(l.speaker) === norm(src.speaker));
    if (!bySpeaker.length) fails.push(`${rid}: speaker ${JSON.stringify(src.speaker)} has no line at ${stamp} in call ${n}`);
    else if (!bySpeaker.some((l) => norm(l.text).includes(q)))
      fails.push(`${rid}: quote is not on the line at ${stamp} in call ${n}: ${JSON.stringify(src.quote)}`);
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
