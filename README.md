# call-to-spec

[![CI](https://github.com/jcallahanp/call-to-spec/actions/workflows/ci.yml/badge.svg)](https://github.com/jcallahanp/call-to-spec/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Status: alpha](https://img.shields.io/badge/status-alpha%20v0.1.0-orange)

Turn a discovery-call transcript into a requirements spec where every requirement is checked, by code, against the words the customer actually said.

**Live demo:** [call-to-spec.pages.dev](https://call-to-spec.pages.dev) ("Run a sample" needs no key)

## What it does

Input: one or more call transcripts (plain text, one line per utterance, `[hh:mm:ss] Speaker: text`).

Output, per customer:

| File | What it is |
|---|---|
| `requirements.json` | The structured record ([schema](docs/schema.md)): requirements, constraints, assumptions, open questions, conflicts, topic coverage. |
| `SPEC.md` | The same record as a readable spec. Each requirement has acceptance criteria and the exact quote it came from. |
| `OPEN-QUESTIONS.md` | A follow-up email draft: the gaps and contradictions to ask the customer about. |
| `checks.json` | Which checks ran, how many attempts it took, and whether everything passed. |

How it works:

1. Claude (your API key) reads the transcript and fills the JSON schema.
2. Plain code checks the result ([docs/checks.md](docs/checks.md)): every quote must appear word-for-word (case and punctuation ignored) on the cited speaker's line at the cited timestamp, IDs must be well formed, every "must" needs acceptance criteria, and every topic the call did not cover must have an open question.
3. If a check fails, the failures go back to the model once. If they still fail, the run is marked for human review (exit code 2). Nothing is silently accepted.
4. Later calls with the same customer are merged into the same record: IDs stay stable, answered questions disappear, and contradictions between calls are listed as conflicts.

### Example output

From [`samples/staged-call-01.txt`](samples/staged-call-01.txt) (a fictional, staged call). Full result: [`samples/runs/larkspur-1/SPEC.md`](samples/runs/larkspur-1/SPEC.md).

```markdown
### R-SYS-1 · Must · functional · agreed

When an inventory level changes in NetSuite, the system shall update the corresponding inventory level in Shopify.

Acceptance criteria:
- [ ] Given an item's inventory quantity is changed in NetSuite, when the sync runs, then the same item in Shopify shows the new quantity.
- [ ] Given the integration is live, then the nightly CSV export is no longer needed to update Shopify inventory.

Source: call 1, Dana Ruiz at 00:00:57: "Inventory changes in NetSuite should show up in Shopify within five minutes."

## Conflicts to resolve

- Normal-day order volume was first given as about two thousand orders per day, then corrected to about three thousand since the wholesale channel was added. The corrected figure (three thousand) is used in R-VOL-1. (00:01:26 Sam Okafor; 00:01:40 Sam Okafor)

## Open questions

- **Q-2** [budget] What is the budget for this project, and what does the CFO need in order to approve the spend? _Why: No budget was discussed, and the CFO must approve the spend._
```

## Why not just give the transcript to an LLM?

You can, and you get a fluent summary. What you don't get:

- **Proof.** A summary can invent a number. Here, every requirement cites a quote and a timestamp, and code rejects the record if that speaker did not say those words (case and punctuation ignored) on that line.
- **Gaps.** A transcript cannot show what nobody asked. Ten required topics (systems, data, volume, latency, security, errors, compliance, budget, timeline, success criteria) are tracked; each one not covered must produce a follow-up question, or the check fails.
- **Contradictions.** "Two thousand orders a day... actually three thousand" becomes a listed conflict, not a silently picked number.
- **A stable contract across calls.** Call 2 updates call 1's record instead of producing a second, unrelated summary.
- **A machine-readable artifact.** The JSON validates against a published schema, so a build agent, a ticketing system or a reviewer can consume it.

## Architecture

```mermaid
flowchart LR
  T["Transcript(s)"] --> E["extract<br/>Claude, your key"]
  E --> C{"checks<br/>plain code"}
  C -- "fail, 1st time" --> E
  C -- pass --> R[render]
  C -- fail again --> H["flag for human review"]
  R --> S["SPEC.md<br/>OPEN-QUESTIONS.md<br/>requirements.json"]

  subgraph engine ["engine/ (TypeScript, one codebase)"]
    E
    C
    R
  end
  engine --- CLI["CLI<br/>Node"]
  engine --- WEB["web/<br/>static app, browser"]
  engine --- API["api/<br/>Cloudflare Worker"]
```

- `engine/` – TypeScript core: extract, checks, render, merge. Used by all three front ends.
- `web/` – static single-page app. Your key stays in your browser and goes straight to Anthropic.
- `api/` – stateless HTTP API (Cloudflare Worker) you deploy yourself. Callers send their own keys per request.
- `python/` – the original Python implementation, kept as a reference. The TypeScript checks and renderer are tested for identical output against it.
- `schema/` and `prompts/` – the single source of truth for the record format and the extraction prompt.

More: [docs/architecture.md](docs/architecture.md).

## Quickstart

Requirements: Node.js 24 (`.nvmrc`; 22 also works), npm, git. An Anthropic API key only for real runs.

### CLI

```sh
git clone https://github.com/jcallahanp/call-to-spec.git call-to-spec && cd call-to-spec
npm ci
export ANTHROPIC_API_KEY=your-key-here
npm run cli -- run samples/staged-call-01.txt
```

Output lands in `out/staged-call-01/`. A run takes about 1-2 minutes per call. Merge a follow-up call by listing both, oldest first:

```sh
npm run cli -- run samples/staged-call-01.txt samples/staged-call-02.txt --out out/larkspur
```

No key yet? These two commands work offline and cost nothing:

```sh
npm run cli -- check samples/runs/larkspur-1/requirements.json samples/staged-call-01.txt
npm run cli -- render samples/runs/larkspur-1/requirements.json --out out/rendered
```

### Web app, locally

```sh
npm run web
```

![The web app showing a precomputed sample: requirements on the left, the transcript as evidence on the right](docs/img/web-app.png)

Open http://127.0.0.1:4173. "Run a sample" shows precomputed results with no key. "Use your own call" runs in your browser with your key. To publish it, upload `web/dist/` (built by `npm run build -w call-to-spec-web`) to any static host: [docs/self-hosting.md](docs/self-hosting.md).

### Self-host the API

```sh
npx wrangler login
npm run deploy -w call-to-spec-api
```

This needs a Cloudflare account. The Workers Free plan covers `check`, `render` and the GitHub endpoint; `/v1/run` streams a long model response and may need the Workers Paid plan's CPU limits (see [docs/self-hosting.md](docs/self-hosting.md)). Endpoints and examples: [docs/api.md](docs/api.md). There is no public hosted API; you run your own.

Full walkthrough: [docs/quickstart.md](docs/quickstart.md).

## Model and cost (bring your own key)

- Default model: `claude-opus-5-5`. Change it with `--model <id>` or `CTS_MODEL=<id>` (CLI), the `model` field (API), or the Model box (web app).
- You pay Anthropic directly, on your own account. Nothing in this project bills you.
- Rough cost: **about $0.10-$0.50 per call** with the default model (list price $4 / $20 per million input / output tokens; the prompt plus schema plus a 30-minute transcript is a few thousand input tokens; the answer, including the model's thinking, is roughly 5,000-20,000 output tokens). A retry after a failed check doubles that call. A merge also sends the previous record as input. This is an estimate, not a measurement; check your Anthropic console for real numbers.

## Limitations

- The engine, CLI and web app take transcripts. Audio is only handled by the optional call-recording routes of the API (Twilio + Deepgram, [docs/calls.md](docs/calls.md)); recordings from other tools need a transcript first.
- Lines need timestamps (`[00:01:22] Name: text`). Quote and timestamp checks depend on them.
- The checks prove that a quote exists, not that the requirement drawn from it is correct. A person still reviews the spec.
- The ten required topics fit integration projects. Other domains need a schema and prompt change.
- English only has been tested. Quote matching normalizes case, punctuation and curly quotes, nothing more.
- Each run is a fresh extraction; results vary a little between runs (requirement wording, how many questions).
- Tested on three staged, fictional calls. Real calls are longer and messier.

## Status

Alpha, v0.1.0. The record format (schema v2) may change before 1.0. See [CHANGELOG.md](CHANGELOG.md).

## Documentation

- [Quickstart](docs/quickstart.md)
- [Architecture](docs/architecture.md)
- [Schema: every field](docs/schema.md)
- [Checks: what they do and why](docs/checks.md)
- [Models: Claude, an OpenAI-compatible server, or Claude Code; eval harness](docs/models.md)
- [API reference](docs/api.md)
- [Automatic call recording (optional)](docs/calls.md)
- [Boomi pack: orchestrate calls from your Boomi account (optional)](docs/boomi.md)
- [Self-hosting](docs/self-hosting.md)
- [FAQ](docs/faq.md)

## Contributing, security, license

- [CONTRIBUTING.md](CONTRIBUTING.md): setup, tests, commit style, how to add a sample call.
- [SECURITY.md](SECURITY.md): no security guarantees; how keys are handled; how to report a problem privately.
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)
- [MIT License](LICENSE). Sample calls are fictional and staged; any resemblance to real companies or people is coincidental.
