"""The shipped sample runs pass the checks, and the frozen parity data the TypeScript engine tests against
(engine/test/py-parity.json) is exactly what this Python reference produces today."""
import json
from pathlib import Path

import pytest

from pipeline.checks import check
from pipeline.render import questions_md, spec_md
from tests.parity_cases import cases

ROOT = Path(__file__).resolve().parents[2]
RUNS = {"larkspur-1": ["staged-call-01.txt"],
        "larkspur-1-2": ["staged-call-01.txt", "staged-call-02.txt"],
        "bramble-1": ["staged-call-03.txt"]}


@pytest.mark.parametrize("run_id", sorted(RUNS))
def test_sample_run_passes_checks_and_renders_identically(run_id):
    d = ROOT / "samples/runs" / run_id
    record = json.loads((d / "requirements.json").read_text())
    transcripts = {i: (ROOT / "samples" / f).read_text() for i, f in enumerate(RUNS[run_id], 1)}
    assert check(record, transcripts) == []
    assert (d / "SPEC.md").read_text() == spec_md(record)
    assert (d / "OPEN-QUESTIONS.md").read_text() == questions_md(record)


def test_parity_file_is_current():
    frozen = json.loads((ROOT / "engine/test/py-parity.json").read_text())
    fresh = []
    for name, rec, ts in cases():
        fails = check(rec, ts)
        ok = not any(f.startswith("schema:") for f in fails)
        fresh.append({"name": name, "record": rec, "transcripts": {str(k): v for k, v in ts.items()},
                      "failures": fails, "spec": spec_md(rec) if ok else None,
                      "questions": questions_md(rec) if ok else None})
    assert frozen == fresh, "regenerate: python python/tests/parity_dump.py > engine/test/py-parity.json"


def test_default_model_matches_engine():
    import re
    from pipeline.extract import DEFAULT_MODEL
    ts = (ROOT / "engine/src/extract.ts").read_text()
    assert re.search(r'export const DEFAULT_MODEL = "([^"]+)"', ts).group(1) == DEFAULT_MODEL
