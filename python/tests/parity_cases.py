import copy, json
from pathlib import Path
ROOT = Path(__file__).resolve().parents[2]  # repository root
def cases():
    T1 = (ROOT / "samples/staged-call-01.txt").read_text(); T2 = (ROOT / "samples/staged-call-02.txt").read_text()
    good = json.loads((ROOT / "fixtures/good-record.json").read_text())
    merged = json.loads((ROOT / "fixtures/merged-01-02.json").read_text())
    yield "good", good, {1: T1}
    yield "merged", merged, {1: T1, 2: T2}
    r = copy.deepcopy(good); r["requirements"][0]["source"]["quote"] = "We process ten thousand orders an hour."; yield "invented-quote", r, {1: T1}
    r = copy.deepcopy(good); r["requirements"][0]["source"]["timestamp"] = "00:09:59"; yield "bad-timestamp", r, {1: T1}
    r = copy.deepcopy(good); r["open_questions"] = [q for q in r["open_questions"] if q["topic"] != "budget"]; yield "no-budget-question", r, {1: T1}
    r = copy.deepcopy(good); r["requirements"][1]["id"] = r["requirements"][0]["id"]; r["constraints"][0]["id"] = "X1"; yield "bad-ids", r, {1: T1}
    r = copy.deepcopy(good); r["requirements"][0]["source"]["quote"] = "Skip it."; yield "short-quote", r, {1: T1}
    r = copy.deepcopy(merged); src = next(q["source"] for q in r["requirements"] if q["source"]["call_number"] == 2); src["call_number"] = 1; yield "wrong-call", r, {1: T1, 2: T2}
    yield "missing-transcript", merged, {1: T1}
    r = copy.deepcopy(good); r["requirements"][0]["acceptance_criteria"] = []; yield "must-no-criteria", r, {1: T1}
    r = copy.deepcopy(good); r["requirements"][0]["source"]["speaker"] = "Sam Okafor"; yield "wrong-speaker", r, {1: T1}
    r = copy.deepcopy(good); r["requirements"][0]["source"]["timestamp"] = "00:01:31"; yield "quote-at-wrong-line", r, {1: T1}
    r = copy.deepcopy(good); r["requirements"][0]["source"]["quote"] = "fictional company, written for the demo"; yield "quote-from-header", r, {1: T1}
