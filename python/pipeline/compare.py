"""Compare runs: python -m pipeline.compare out/run-1 out/run-2 ... -> overlap of requirement (topic, priority) and statements."""
import json
import sys
from pathlib import Path

from .checks import norm


def load(d):
    return json.loads((Path(d) / "requirements.json").read_text())


def keyset(r):
    return {(q["topic"], q["source"]["timestamp"]) for q in r["requirements"]}


def main():
    runs = [load(d) for d in sys.argv[1:]]
    base = keyset(runs[0])
    report = []
    for d, r in zip(sys.argv[1:], runs):
        k = keyset(r)
        overlap = len(base & k) / max(len(base | k), 1)
        cov = {t: v["status"] for t, v in r["topic_coverage"].items()}
        report.append({"run": d, "requirements": len(r["requirements"]), "jaccard_vs_run1": round(overlap, 2),
                       "must": sum(q["priority"] == "must" for q in r["requirements"]),
                       "open_questions": len(r["open_questions"]), "coverage": cov,
                       "passed": json.loads((Path(d) / "checks.json").read_text())["passed"]})
    print(json.dumps(report, indent=1))


if __name__ == "__main__":
    main()
