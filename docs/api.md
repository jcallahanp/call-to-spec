# API reference

The API is a Cloudflare Worker ([`api/src/worker.ts`](../api/src/worker.ts)) that wraps the engine. It is stateless and bring-your-own-key: every request that needs a key carries it in a header, and nothing is stored. There is no public instance; deploy your own ([self-hosting.md](self-hosting.md)).

In the examples, `$API` is your Worker URL, e.g. `https://<your-worker>.workers.dev`, or `http://127.0.0.1:8787` with `npm run dev -w call-to-spec-api`.

## Conventions

- Request and response bodies are JSON. Send `content-type: application/json`.
- Responses carry `cache-control: no-store`.
- Errors: `{"error": "<message>"}` with status `400` (bad input, or an error from GitHub), `401` (missing key or token, or Anthropic or GitHub rejected it), `404` (unknown path or method), `413` (body over 1,300,000 bytes; checked before parsing), `502` (other Anthropic API error). Messages are cut to 500 characters.
- `repo` must be `owner/name` (letters, digits, `_`, `.`, `-`; no `.` or `..`). `branch` and `base` must be plain branch names (segments of the same characters, no `..`).
- `calls` is always an array of transcript strings, oldest first: at least 1, at most 6, each under 200,000 characters.
- No CORS headers are sent, so browsers on other sites cannot call the API. It is meant for servers, scripts and orchestration tools. (The web app does not use the API; it calls Anthropic directly.)

## Headers

| Header | Used by | Value |
|---|---|---|
| `content-type` | all POSTs | `application/json` |
| `x-anthropic-key` | `/v1/run` | Your Anthropic API key. Used for this request only. |
| `x-github-token` | `/v1/github/*` | A GitHub token with contents and pull-request write access to the target repository. Used for this request only. |

## `GET /`

Describes the API and reports the engine version.

```sh
curl -s $API/
```

```json
{
 "name": "call-to-spec API",
 "version": "0.1.0",
 "docs": "POST /v1/run, /v1/check, /v1/render, /v1/github/inbox, /v1/github/pr, /v1/github/archive; GET /v1/schema",
 "byok": true,
 "security": "none guaranteed"
}
```

## `GET /v1/schema`

Returns the JSON Schema of the record (`schema/requirements.schema.json`).

## `POST /v1/run`

Extract, check (one retry), merge and render. Takes about 1-2 minutes per call, up to about 4 with a retry; with 6 calls, allow up to roughly 25 minutes. Set your client timeout accordingly. Billed to the key you send. May need the Workers Paid plan (CPU time; see [self-hosting.md](self-hosting.md#limits-to-know)).

Request:

```json
{
  "calls": ["[00:00:05] Alex Rivera: Thanks for making time...\n...", "...call 2..."],
  "model": "claude-opus-5-5"
}
```

`model` is optional (default `claude-opus-5-5`, the engine's `DEFAULT_MODEL`).

```sh
jq -n --rawfile c1 samples/staged-call-01.txt '{calls: [$c1]}' |
  curl -s $API/v1/run -H "content-type: application/json" -H "x-anthropic-key: $ANTHROPIC_API_KEY" -d @- > run.json
jq '{passed, failures}' run.json
```

Response:

```json
{
 "passed": true,
 "failures": [],
 "attempts": [{ "call": 1, "attempt": 1, "seconds": 67.6, "failures": [] }],
 "record": { "schema_version": "2", "call": { "customer": "Larkspur Home Goods", "...": "..." } },
 "spec_md": "# SPEC: Larkspur Home Goods\n...",
 "questions_md": "Subject: Follow-up questions from our call (2026-12-02)\n..."
}
```

`passed: false` means the checks still failed after the retry; `failures` lists them. `spec_md` and `questions_md` are `null` only if the record does not match the schema.

## `POST /v1/check`

Run the deterministic checks on a record you already have. No key, no model call.

```sh
jq -n --slurpfile r samples/runs/larkspur-1/requirements.json --rawfile c1 samples/staged-call-01.txt \
  '{record: $r[0], calls: [$c1]}' | curl -s $API/v1/check -H "content-type: application/json" -d @-
```

```json
{
 "failures": []
}
```

A record with an invented quote:

```json
{
 "failures": [
  "R-SYS-1: quote not found in call 1 transcript: \"We process ten thousand orders an hour.\""
 ]
}
```

## `POST /v1/render`

Render `SPEC.md` and `OPEN-QUESTIONS.md` from a record. No key. The record is validated against the schema first; if it does not match, the response is `400` with `{"error": "record does not match the schema", "failures": ["schema: ..."]}`.

```sh
jq -n --slurpfile r samples/runs/larkspur-1/requirements.json '{record: $r[0]}' |
  curl -s $API/v1/render -H "content-type: application/json" -d @- | jq -r .spec_md
```

```json
{
 "spec_md": "# SPEC: Larkspur Home Goods\n\nCalls 1 (latest 2026-12-02). Participants: ...",
 "questions_md": "Subject: Follow-up questions from our call (2026-12-02)\n..."
}
```

## GitHub endpoints

These let an orchestrator keep calls and specs in a GitHub repository (see [architecture.md](architecture.md#multi-call-inbox-api)). Repository layout:

```
inbox/<customer>/call-1.txt        new calls, numbered oldest first
processed/<customer>/call-1.txt    calls already turned into a spec
```

`<customer>` may contain letters, digits, `_`, `.` and `-`.

### `POST /v1/github/inbox`

Lists customers that have new calls in `inbox/`. For each, returns all of that customer's calls (processed and new, oldest first), so you can run a full merge.

```json
{ "repo": "<owner>/<repo>" }
```

```json
{
 "items": [
  {
   "customer": "larkspur",
   "call_files": ["processed/larkspur/call-1.txt", "inbox/larkspur/call-2.txt"],
   "new_files": ["inbox/larkspur/call-2.txt"],
   "calls": ["...call 1 text...", "...call 2 text..."]
  }
 ]
}
```

### `POST /v1/github/pr`

Creates a branch from the base branch, commits the given files in one commit, and opens a pull request.

```json
{
  "repo": "<owner>/<repo>",
  "base": "main",
  "branch": "spec/larkspur-call-2",
  "title": "Spec: Larkspur Home Goods (calls 1-2)",
  "body": "Generated by call-to-spec. All checks passed.",
  "files": {
    "specs/larkspur/SPEC.md": "# SPEC: ...",
    "specs/larkspur/requirements.json": "{...}",
    "specs/larkspur/OPEN-QUESTIONS.md": "..."
  }
}
```

`base` is optional (default: the repository's default branch). `body` is optional. The branch must not exist yet.

```json
{ "url": "https://github.com/<owner>/<repo>/pull/7", "number": 7 }
```

### `POST /v1/github/archive`

Moves files from `inbox/` to `processed/` in one commit on the default branch. Call it after the PR is open.

```json
{ "repo": "<owner>/<repo>", "files": ["inbox/larkspur/call-2.txt"] }
```

```json
{ "moved": 1, "commit": "3f9c..." }
```

Only paths of the form `inbox/<customer>/call-<n>.txt` are accepted.

## Typical orchestration

1. `POST /v1/github/inbox` → items.
2. For each item: `POST /v1/run` with `calls`.
3. If `passed`: `POST /v1/github/pr` with `spec_md`, `questions_md` and the record. If not: open the PR anyway with "needs review" in the title, or alert a person.
4. `POST /v1/github/archive` with the item's `new_files`.

## Testing the API

`npm test -w call-to-spec-api` runs the contract tests in-process (no network, fake model, fake GitHub). Against a deployed Worker:

```sh
BASE=https://<your-worker>.workers.dev npm test -w call-to-spec-api
```

(The tests that need the fake model or fake GitHub are skipped then; nothing is billed.)
