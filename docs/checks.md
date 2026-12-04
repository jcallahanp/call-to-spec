# Checks

The checks are plain code: [`engine/src/checks.ts`](../engine/src/checks.ts), mirrored exactly by [`python/pipeline/checks.py`](../python/pipeline/checks.py). They take the record and the transcripts and return a list of failure messages. An empty list means the record passed.

```ts
import { check } from "call-to-spec";
const failures = check(record, { 1: call1Text, 2: call2Text });
```

From the command line, offline:

```sh
npm run cli -- check out/larkspur/requirements.json samples/staged-call-01.txt samples/staged-call-02.txt
```

## Why checks at all

A language model is good at reading a messy conversation and writing a clean structure. It is not reliable at never inventing a detail. The checks do not ask the model whether it was right. They test facts that code can test: does this text appear in that transcript, does this timestamp exist, does every gap have a question. The model's confidence counts for nothing.

What the checks prove: every requirement is anchored to something a person on the call really said, and the record is complete in form.

What they do not prove: that the requirement correctly interprets the quote. A person still reviews the spec. The quote and timestamp next to every requirement make that review fast.

## The checks, in order

### 1. Schema

The record is validated against `schema/requirements.schema.json`. If this fails, the other checks are skipped (they assume the shape is right) and only schema errors are returned, e.g.:

```
schema: requirements/0/priority: must be equal to one of the allowed values
```

The wording of schema messages comes from the validator library (Ajv in TypeScript, `jsonschema` in Python) and differs between the two implementations. All other messages are identical.

### 2. Every merged call has a transcript

```
call.calls_merged lists call 2 but no transcript for it was given
```

You cannot check a merged record without all of its transcripts.

### 3. Every quote is in its own call's transcript

For each requirement source, constraint source and conflict source:

- The quote and the transcript are both normalized: lower case, curly quotes made straight, every character that is not a letter, digit, underscore, whitespace or apostrophe replaced by a space, runs of whitespace collapsed. The normalized quote must be a substring of the normalized transcript of the call named in `call_number`.
- A normalized quote shorter than 8 characters fails as "too short to verify": "Yes." or "Skip it." appear in almost any call and prove nothing.
- A quote cited to the wrong call fails, even if it exists in another call.

```
R-VOL-1: quote not found in call 1 transcript: "We process ten thousand orders an hour."
R-RPT-1: quote too short to verify: "Skip it."
R-SYS-4: cites call 3, which was not given
```

Why normalize: models fix punctuation and capitalization when copying. That is harmless. Changing words is not, and is caught.

### 4. Every timestamp exists in that call

The timestamp must appear as written in the transcript of the cited call (pattern `m:ss`, `mm:ss` or `h:mm:ss`). This catches made-up or shifted timestamps.

```
R-SYS-1: timestamp "00:09:59" not in call 1 transcript
```

Note: this checks that the timestamp exists in the call, not that it is the timestamp of the exact line holding the quote.

### 5. IDs are well formed and unique

Requirements `R-(SYS|DAT|VOL|SLA|SEC|ERR|CMP|USR|RPT|OTH)-<n>`, constraints `C-<n>`, assumptions `A-<n>`, questions `Q-<n>`; no duplicates within a list.

```
requirements: duplicate ids ["R-SYS-1"]
constraints: bad id "X1"
```

Stable IDs let a later call update a requirement instead of creating a second one, and let tickets and PR comments refer to `R-SLA-1` safely.

### 6. Every "must" has acceptance criteria

```
R-SYS-2: must-have without acceptance criteria
```

A must-have nobody can test is not a contract.

### 7. Coverage is consistent

- Every requirement ID listed in `topic_coverage` must exist.
- Every topic whose status is `partial` or `missing` must have at least one open question with that topic.

```
topic_coverage.budget is missing but no open question has topic "budget"
topic_coverage.volume: unknown requirement R-VOL-9
```

This is the gap detection: a topic nobody discussed cannot quietly disappear; it turns into a question for the customer.

## What happens on failure

`pipeline.run` (CLI, web app and API all use it):

1. Extract, then check.
2. If there are failures, send them back to the model as a list ("Your previous record failed these checks. Fix them: ...") with the same input, once.
3. If the second attempt still fails, stop. `passed` is `false`, the CLI exits with code 2, files are still written (except the Markdown files when the record does not even match the schema). Treat it as "needs human review".

For multi-call runs, each call gets its own attempt-and-retry. A failure on call 2 stops the run there.

`checks.json` records every attempt: call number, attempt number, seconds, and the failures.

## Adding a check

1. Add it to `engine/src/checks.ts` **and** `python/pipeline/checks.py`, with the same message text.
2. Add a broken-record case to `python/tests/parity_cases.py` and a test to `python/tests/test_checks.py`.
3. Regenerate the parity data: `cd python && .venv/bin/python tests/parity_dump.py > ../engine/test/py-parity.json`.
4. Make sure the shipped sample runs still pass (`npm test` checks this), or explain in the PR why they should change.
5. If the model needs to know about the rule, say it in `prompts/extract.md` in one plain sentence.
