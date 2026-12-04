import copy
import json
from pathlib import Path

from pipeline.checks import check
from pipeline.render import spec_md, questions_md

ROOT = Path(__file__).resolve().parents[2]  # repository root
T = (ROOT / "samples/staged-call-01.txt").read_text()
GOOD = json.loads((ROOT / "fixtures/good-record.json").read_text())


def test_good_record_passes():
    assert check(GOOD, T) == []


def test_invented_quote_fails():
    r = copy.deepcopy(GOOD)
    r["requirements"][0]["source"]["quote"] = "We process ten thousand orders an hour."
    assert any("quote not found" in f for f in check(r, T))


def test_wrong_timestamp_fails():
    r = copy.deepcopy(GOOD)
    r["requirements"][0]["source"]["timestamp"] = "00:09:59"
    assert any("timestamp" in f for f in check(r, T))


def test_missing_topic_needs_question():
    r = copy.deepcopy(GOOD)
    r["open_questions"] = [q for q in r["open_questions"] if q["topic"] != "budget"]
    assert any("topic_coverage.budget" in f for f in check(r, T))


def test_schema_violation_fails():
    r = copy.deepcopy(GOOD)
    r["requirements"][0]["priority"] = "critical"
    assert any(f.startswith("schema:") for f in check(r, T))


def test_bad_and_duplicate_ids_fail():
    r = copy.deepcopy(GOOD)
    r["requirements"][1]["id"] = r["requirements"][0]["id"]
    r["constraints"][0]["id"] = "X1"
    f = check(r, T)
    assert any("duplicate" in x for x in f) and any("bad id" in x for x in f)


def test_render_has_every_id():
    s = spec_md(GOOD) + questions_md(GOOD)
    for k in ("requirements", "constraints", "open_questions"):
        for x in GOOD[k]:
            assert x["id"] in spec_md(GOOD)


T2 = (ROOT / "samples/staged-call-02.txt").read_text()
MERGED = json.loads((ROOT / "fixtures/merged-01-02.json").read_text())


def test_merged_record_passes():
    assert check(MERGED, {1: T, 2: T2}) == []


def test_quote_cited_to_wrong_call_fails():
    r = copy.deepcopy(MERGED)
    src = next(q["source"] for q in r["requirements"] if q["source"]["call_number"] == 2)
    src["call_number"] = 1
    assert any("not found in call 1" in f or "not in call 1" in f for f in check(r, {1: T, 2: T2}))


def test_merged_record_needs_all_transcripts():
    assert any("no transcript" in f or "was not given" in f for f in check(MERGED, {1: T}))


def test_wrong_speaker_fails():
    r = copy.deepcopy(GOOD)
    r["requirements"][0]["source"]["speaker"] = "Sam Okafor"
    assert any("has no line at" in f for f in check(r, T))


def test_quote_moved_to_another_line_fails():
    r = copy.deepcopy(GOOD)
    r["requirements"][0]["source"]["timestamp"] = "00:01:31"  # another Dana Ruiz line
    assert any("quote is not on the line at 00:01:31" in f for f in check(r, T))


def test_header_lines_are_not_evidence():
    r = copy.deepcopy(GOOD)
    r["requirements"][0]["source"]["quote"] = "fictional company, written for the demo"
    assert any("quote not found" in f for f in check(r, T))


def test_continuation_line_belongs_to_previous_utterance():
    from pipeline.checks import parse_transcript
    p = parse_transcript("# note\n[00:00:01] A: one two\nthree four\n[00:00:09] B: five")
    assert p["lines"] == [{"ts": "00:00:01", "speaker": "A", "text": "one two three four"},
                          {"ts": "00:00:09", "speaker": "B", "text": "five"}]
    assert "note" not in p["body"]
