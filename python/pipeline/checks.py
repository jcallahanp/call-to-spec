"""Deterministic checks on a requirements record. The model's word counts for nothing here."""
import json
import re
from jsonschema import Draft202012Validator

from .extract import SCHEMA

ID_RE = {"requirements": re.compile(r"^R-(SYS|DAT|VOL|SLA|SEC|ERR|CMP|USR|RPT|OTH)-\d+$"),
         "constraints": re.compile(r"^C-\d+$"), "assumptions": re.compile(r"^A-\d+$"),
         "open_questions": re.compile(r"^Q-\d+$")}


def norm(s: str) -> str:
    s = s.lower().replace("’", "'").replace("‘", "'").replace("“", '"').replace("”", '"')
    s = re.sub(r"[^\w\s']", " ", s)
    return re.sub(r"\s+", " ", s).strip()


# A transcript line: "[00:01:22] Speaker Name: text" (brackets optional). Lines starting with "#" are notes.
LINE_RE = re.compile(r"^\s*\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s+([^:]+?)\s*:\s*(.*)$")


def parse_transcript(text: str) -> dict:
    """-> {"body": text without '#' lines, "lines": [{"ts", "speaker", "text"}]}.
    A non-empty line without a timestamp continues the previous utterance."""
    body, lines = [], []
    for raw in re.split(r"\r?\n", text):
        if raw.lstrip().startswith("#"):
            continue
        body.append(raw)
        m = LINE_RE.match(raw)
        if m:
            lines.append({"ts": m.group(1), "speaker": m.group(2).strip(), "text": m.group(3)})
        elif raw.strip() and lines:
            lines[-1]["text"] += " " + raw.strip()
    return {"body": "\n".join(body), "lines": lines}


def check(record: dict, transcripts) -> list[str]:
    """transcripts: str (single call 1) or {call_number: text}."""
    if isinstance(transcripts, str):
        transcripts = {1: transcripts}
    fails = [f"schema: {'/'.join(map(str, e.path))}: {e.message}"
             for e in Draft202012Validator(SCHEMA).iter_errors(record)]
    if fails:
        return fails
    parsed = {n: parse_transcript(t) for n, t in transcripts.items()}
    norms = {n: norm(p["body"]) for n, p in parsed.items()}
    stamps = {n: {line["ts"] for line in p["lines"]} for n, p in parsed.items()}
    for n in record["call"]["calls_merged"]:
        if n not in transcripts:
            fails.append(f"call.calls_merged lists call {n} but no transcript for it was given")

    sources = [(r["id"], r["source"]) for r in record["requirements"]] + \
              [(c["id"], c["source"]) for c in record["constraints"]] + \
              [(f"conflict {i + 1}", s) for i, c in enumerate(record["conflicts"]) for s in c["sources"]]
    for rid, src in sources:
        n = src["call_number"]
        if n not in transcripts:
            fails.append(f"{rid}: cites call {n}, which was not given")
            continue
        q = norm(src["quote"])
        quote_ok = False
        if len(q) < 8:
            fails.append(f"{rid}: quote too short to verify: {json.dumps(src['quote'], ensure_ascii=False)}")
        elif q not in norms[n]:
            fails.append(f"{rid}: quote not found in call {n} transcript: {json.dumps(src['quote'], ensure_ascii=False)}")
        else:
            quote_ok = True
        ts = src["timestamp"]
        if ts not in stamps[n]:
            fails.append(f"{rid}: timestamp {json.dumps(ts, ensure_ascii=False)} not in call {n} transcript")
            continue
        if not quote_ok:
            continue
        at_ts = [line for line in parsed[n]["lines"] if line["ts"] == ts]
        by_speaker = [line for line in at_ts if norm(line["speaker"]) == norm(src["speaker"])]
        if not by_speaker:
            fails.append(f"{rid}: speaker {json.dumps(src['speaker'], ensure_ascii=False)} has no line at {ts} in call {n}")
        elif not any(q in norm(line["text"]) for line in by_speaker):
            fails.append(f"{rid}: quote is not on the line at {ts} in call {n}: {json.dumps(src['quote'], ensure_ascii=False)}")

    for key, rx in ID_RE.items():
        ids = [x["id"] for x in record[key]]
        for x in ids:
            if not rx.match(x):
                fails.append(f"{key}: bad id {json.dumps(x)}")
        dup = {x for x in ids if ids.count(x) > 1}
        if dup:
            fails.append(f"{key}: duplicate ids {json.dumps(sorted(dup))}")

    for r in record["requirements"]:
        if r["priority"] == "must" and not r["acceptance_criteria"]:
            fails.append(f"{r['id']}: must-have without acceptance criteria")

    req_ids = {r["id"] for r in record["requirements"]}
    q_topics = {q["topic"] for q in record["open_questions"]}
    for topic, cov in record["topic_coverage"].items():
        for rid in cov["requirement_ids"]:
            if rid not in req_ids:
                fails.append(f"topic_coverage.{topic}: unknown requirement {rid}")
        if cov["status"] != "covered" and topic not in q_topics:
            fails.append(f"topic_coverage.{topic} is {cov['status']} but no open question has topic {json.dumps(topic)}")
    return fails
