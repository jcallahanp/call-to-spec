# Architecture

## The idea in one sentence

The model writes, code checks: Claude turns a transcript into a structured record, and deterministic code decides whether that record is acceptable.

## Data flow

```mermaid
sequenceDiagram
  participant U as You (CLI / web / API caller)
  participant P as pipeline.run
  participant X as extract (Claude, your key)
  participant C as check (code)
  participant R as render (code)
  U->>P: calls [t1, t2, ...] (oldest first)
  loop each call n
    P->>X: transcript n (+ record so far, if n > 1)
    X-->>P: record (JSON, schema-constrained)
    P->>C: record + all transcripts so far
    alt checks fail (first attempt)
      P->>X: same input + list of failures
      X-->>P: fixed record
      P->>C: check again
    end
    Note over P: still failing: stop, passed = false
  end
  P->>R: final record
  R-->>U: SPEC.md, OPEN-QUESTIONS.md (+ requirements.json, checks.json)
```

## Steps

1. **Extract** (`engine/src/extract.ts`). One streaming Messages API call with:
   - system prompt: `prompts/extract.md`;
   - structured output: the JSON Schema in `schema/requirements.schema.json` (`output_config.format`), so the reply always parses and has every field;
   - adaptive thinking, effort `high`, `max_tokens` 64,000;
   - user message: the transcript wrapped in `<transcript call_number="n">`, plus `<previous_record>` when merging, plus the list of failed checks on a retry.
2. **Check** (`engine/src/checks.ts`). Pure function `check(record, transcripts) -> string[]`. Empty list means pass. See [checks.md](checks.md).
3. **Retry once.** Failures are sent back as a bullet list. One retry only: if the model cannot fix it with the exact list of problems, a person should look.
4. **Merge** (same extract call, "MERGE MODE" in the prompt). The previous record goes in as input. The model keeps IDs, removes answered questions, adds new ones and records contradictions as conflicts. The checks then verify every quote against the transcript of the call it cites (`call_number`).
5. **Render** (`engine/src/render.ts`). Fixed templates, no model. Same record in, same bytes out.

## Packages

```
schema/requirements.schema.json   record format (source of truth)
prompts/extract.md                extraction prompt (source of truth)
engine/                           TypeScript core, npm package "call-to-spec"
  scripts/gen.mjs                 copies schema + prompt into src/generated.ts and precompiles the
                                  JSON Schema validator (src/validate.generated.js); run by build/test/cli
  src/extract.ts                  the model call
  src/checks.ts                   deterministic checks
  src/render.ts                   SPEC.md / OPEN-QUESTIONS.md
  src/pipeline.ts                 extract -> check -> retry, call by call
  src/cli.ts                      `call-to-spec run | check | render`
web/                              static app: esbuild bundles web/src/app.ts + engine into dist/app.js
api/                              Cloudflare Worker: HTTP wrapper around the engine + GitHub helpers
python/                           reference implementation (same prompt, schema, checks, templates)
samples/                          staged, fictional transcripts + precomputed runs (samples/runs/)
fixtures/                         frozen records used by tests
```

### Why the validator is precompiled

Cloudflare Workers forbid `eval` / `new Function`, which Ajv uses to compile schemas at runtime. `scripts/gen.mjs` compiles the schema ahead of time into plain JavaScript (Ajv standalone code). The same file is used in Node, the browser and the Worker.

### Why there is a Python version

The pipeline was first written in Python. The TypeScript port is tested against it: `python/tests/parity_dump.py` runs the Python checks and renderer on ten cases (good records and deliberately broken ones) and stores the results in `engine/test/py-parity.json`; `engine/test/parity.test.ts` requires the TypeScript output to be identical, byte for byte. A Python test fails if that file is stale. If you change a check or the renderer, change both and regenerate (see CONTRIBUTING.md).

## Where keys go

| Front end | Anthropic key | GitHub token |
|---|---|---|
| CLI | `ANTHROPIC_API_KEY` env var (or `.env`), sent only to the Anthropic API | not used |
| Web app | typed into the page, kept in memory, sent from the browser straight to `api.anthropic.com` | not used |
| API | `x-anthropic-key` request header, used for that request only | `x-github-token` request header, used for that request only |

Nothing is written to disk or logged by this code. See [SECURITY.md](../SECURITY.md) for what that does and does not mean.

## Multi-call inbox (API)

The API also has three GitHub endpoints that let an orchestrator (a cron job, a GitHub Action, an iPaaS process) run the whole loop:

```
inbox/<customer>/call-<n>.txt     new transcripts land here
processed/<customer>/call-<n>.txt moved here after a spec PR is opened
```

`POST /v1/github/inbox` lists customers with new calls (returning all their calls, processed and new, oldest first, so the spec is a full merge); `/v1/run` builds the spec; `/v1/github/pr` opens a pull request with it; `/v1/github/archive` moves the new calls to `processed/`. Details in [api.md](api.md). The Boomi pack ([boomi.md](boomi.md)) is one such orchestrator.
