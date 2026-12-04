"""Requirements record -> SPEC.md and OPEN-QUESTIONS.md (fixed templates, no model)."""

PRI = {"must": "Must", "should": "Should", "could": "Could", "wont": "Won't"}


def spec_md(r: dict) -> str:
    c = r["call"]
    out = [f"# SPEC: {c['customer']}", "",
           f"Calls {', '.join(map(str, c['calls_merged']))} (latest {c['date']}). Participants: " +
           ", ".join(f"{p['name']} ({p['role']}, {p['side']})" for p in c["participants"]), "",
           "> The transcript is evidence. This spec is the contract. Build from this file.", "",
           "## Summary", "", r["summary"], "", "## Requirements", ""]
    for q in r["requirements"]:
        out += [f"### {q['id']} · {PRI[q['priority']]} · {q['type'].replace('_', '-')} · {q['status']}", "",
                q["statement"], "", "Acceptance criteria:"]
        out += [f"- [ ] {a}" for a in q["acceptance_criteria"]] or ["- (none)"]
        s = q["source"]
        out += ["", f"Source: call {s['call_number']}, {s['speaker']} at {s['timestamp']}: \"{s['quote']}\"", ""]
    out += ["## Constraints", ""]
    out += [f"- **{x['id']}** ({x['category']}): {x['statement']}  \n  Source: {x['source']['speaker']} at {x['source']['timestamp']}: \"{x['source']['quote']}\"" for x in r["constraints"]] or ["- none"]
    out += ["", "## Assumptions", ""]
    out += [f"- **{a['id']}**: {a['statement']} (risk if wrong: {a['risk_if_wrong']})" for a in r["assumptions"]] or ["- none"]
    out += ["", "## Topic coverage", "", "| Topic | Status | Requirements |", "|---|---|---|"]
    out += [f"| {t} | {v['status']} | {', '.join(v['requirement_ids']) or '-'} |" for t, v in r["topic_coverage"].items()]
    if r["conflicts"]:
        out += ["", "## Conflicts to resolve", ""]
        out += [f"- {x['description']} (" + "; ".join(f"{s['timestamp']} {s['speaker']}" for s in x["sources"]) + ")" for x in r["conflicts"]]
    out += ["", "## Open questions", ""]
    out += [f"- **{q['id']}** [{q['topic']}] {q['question']} _Why: {q['why_it_matters']}_" for q in r["open_questions"]] or ["- none"]
    return "\n".join(out) + "\n"


def questions_md(r: dict) -> str:
    c = r["call"]
    lines = [f"Subject: Follow-up questions from our call ({c['date']})", "",
             f"Thanks for the time on the call. To finish the spec, we need a few answers:", ""]
    lines += [f"{i}. {q['question']}" for i, q in enumerate(r["open_questions"], 1)]
    if r["conflicts"]:
        lines += ["", "We also heard two different answers on these points; which is right?", ""]
        lines += [f"- {x['description']}" for x in r["conflicts"]]
    return "\n".join(lines) + "\n"
