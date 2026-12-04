// Record -> SPEC.md / OPEN-QUESTIONS.md. Byte-identical to python/pipeline/render.py (parity-tested).
import type { RecordV2 } from "./types.js";

const PRI: Record<string, string> = { must: "Must", should: "Should", could: "Could", wont: "Won't" };

export function specMd(r: RecordV2): string {
  const c = r.call;
  const out: string[] = [`# SPEC: ${c.customer}`, "",
    `Calls ${c.calls_merged.join(", ")} (latest ${c.date}). Participants: ` +
      c.participants.map((p) => `${p.name} (${p.role}, ${p.side})`).join(", "), "",
    "> The transcript is evidence. This spec is the contract. Build from this file.", "",
    "## Summary", "", r.summary, "", "## Requirements", ""];
  for (const q of r.requirements) {
    out.push(`### ${q.id} · ${PRI[q.priority]} · ${q.type.replace(/_/g, "-")} · ${q.status}`, "", q.statement, "", "Acceptance criteria:");
    if (q.acceptance_criteria.length) out.push(...q.acceptance_criteria.map((a) => `- [ ] ${a}`)); else out.push("- (none)");
    const s = q.source;
    out.push("", `Source: call ${s.call_number}, ${s.speaker} at ${s.timestamp}: "${s.quote}"`, "");
  }
  out.push("## Constraints", "");
  if (r.constraints.length) out.push(...r.constraints.map((x) =>
    `- **${x.id}** (${x.category}): ${x.statement}  \n  Source: ${x.source.speaker} at ${x.source.timestamp}: "${x.source.quote}"`));
  else out.push("- none");
  out.push("", "## Assumptions", "");
  if (r.assumptions.length) out.push(...r.assumptions.map((a) => `- **${a.id}**: ${a.statement} (risk if wrong: ${a.risk_if_wrong})`));
  else out.push("- none");
  out.push("", "## Topic coverage", "", "| Topic | Status | Requirements |", "|---|---|---|");
  out.push(...Object.entries(r.topic_coverage).map(([t, v]) => `| ${t} | ${v.status} | ${v.requirement_ids.join(", ") || "-"} |`));
  if (r.conflicts.length) {
    out.push("", "## Conflicts to resolve", "");
    out.push(...r.conflicts.map((x) => `- ${x.description} (` + x.sources.map((s) => `${s.timestamp} ${s.speaker}`).join("; ") + ")"));
  }
  out.push("", "## Open questions", "");
  if (r.open_questions.length) out.push(...r.open_questions.map((q) => `- **${q.id}** [${q.topic}] ${q.question} _Why: ${q.why_it_matters}_`));
  else out.push("- none");
  return out.join("\n") + "\n";
}

export function questionsMd(r: RecordV2): string {
  const lines = [`Subject: Follow-up questions from our call (${r.call.date})`, "",
    "Thanks for the time on the call. To finish the spec, we need a few answers:", ""];
  lines.push(...r.open_questions.map((q, i) => `${i + 1}. ${q.question}`));
  if (r.conflicts.length) {
    lines.push("", "We also heard two different answers on these points; which is right?", "");
    lines.push(...r.conflicts.map((x) => `- ${x.description}`));
  }
  return lines.join("\n") + "\n";
}
