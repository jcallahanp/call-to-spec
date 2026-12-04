"""CLI: python -m pipeline.run <call1.txt> [call2.txt ...] [--out out/<name>] [--backend api|cli] [--model id]
One call: extract. Several calls: extract call 1, then merge each later call into the record.
Each step: extract -> check -> (one retry with the failures). Writes requirements.json, SPEC.md,
OPEN-QUESTIONS.md, checks.json. Exit 0 = all checks passed; 2 = flagged for human review (still written)."""
import argparse
import json
import sys
import time
from pathlib import Path

from .checks import check
from .extract import extract, model_for
from .render import questions_md, spec_md


def step(transcripts: dict, n: int, previous, backend, model):
    attempts, feedback, record, fails = [], None, None, ["not run"]
    for a in (1, 2):
        t0 = time.time()
        record = extract(transcripts[n], feedback, backend, previous, n, model)
        fails = check(record, transcripts)
        attempts.append({"call": n, "attempt": a, "seconds": round(time.time() - t0, 1), "failures": fails})
        if not fails:
            break
        feedback = "\n".join(f"- {f}" for f in fails)
    return record, fails, attempts


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("transcripts", nargs="+")
    ap.add_argument("--out")
    ap.add_argument("--backend", choices=["api", "cli"], default="api",
                    help="api (default): your ANTHROPIC_API_KEY; cli: uses a local Claude Code install")
    ap.add_argument("--model", help="model id (default: $CTS_MODEL or claude-opus-5-5; for --backend cli: $CTS_CLI_MODEL or opus)")
    a = ap.parse_args()
    paths = [Path(p) for p in a.transcripts]
    out = Path(a.out or f"out/{paths[-1].stem}")
    out.mkdir(parents=True, exist_ok=True)

    transcripts, record, log, fails = {}, None, [], []
    for n, p in enumerate(paths, 1):
        transcripts[n] = p.read_text()
        record, fails, attempts = step(transcripts, n, record, a.backend, a.model)
        log += attempts
        if fails:
            break

    (out / "requirements.json").write_text(json.dumps(record, indent=2) + "\n")
    (out / "checks.json").write_text(json.dumps({"model": a.model or model_for(a.backend), "backend": a.backend, "calls": [str(p) for p in paths],
                                                 "passed": not fails, "attempts": log}, indent=2) + "\n")
    if not any(f.startswith("schema:") for f in fails):
        (out / "SPEC.md").write_text(spec_md(record))
        (out / "OPEN-QUESTIONS.md").write_text(questions_md(record))
    print(json.dumps({"out": str(out), "passed": not fails, "steps": len(log), "failures": fails}, indent=2))
    return 0 if not fails else 2


if __name__ == "__main__":
    sys.exit(main())
