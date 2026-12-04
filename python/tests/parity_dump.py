"""Dump Python check/render results for a set of cases, for the TS parity test. Usage: python tests/parity_dump.py > engine/test/py-parity.json"""
import copy, json, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from pipeline.checks import check
from pipeline.render import spec_md, questions_md
from tests.parity_cases import cases
out = []
for name, rec, ts in cases():
    out.append({"name": name, "record": rec, "transcripts": {str(k): v for k, v in ts.items()},
                "failures": check(rec, ts),
                "spec": spec_md(rec) if not any(f.startswith("schema:") for f in check(rec, ts)) else None,
                "questions": questions_md(rec) if not any(f.startswith("schema:") for f in check(rec, ts)) else None})
print(json.dumps(out))
