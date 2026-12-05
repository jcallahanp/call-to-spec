# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Model switch ([docs/models.md](docs/models.md)): providers `anthropic` (default, unchanged), `openai-compatible` (any `/v1/chat/completions` server; JSON-schema `response_format` with a prompt-only fallback) and `claude-code` (local `claude -p`, Node only). Chosen by `--provider`/`--model`/`--base-url` or `CTS_PROVIDER`/`CTS_MODEL`/`CTS_BASE_URL`, and in the Worker by `PROVIDER`/`MODEL`/`BASE_URL`; merges can use another model (`--merge-provider`, `MERGE_PROVIDER`). Offline tests with a fake OpenAI-compatible server.

- Eval harness: `npm run eval -- --provider ... --set samples|<file.jsonl>|<dir>` reports format-valid, checks passed on the first try and after one retry, as passed/total records, in JSON and Markdown.

- Optional automatic call recording in the API ([docs/calls.md](docs/calls.md)): Twilio bridge and inbound calls with a recording notice, two-channel recording, Deepgram per-channel transcripts, merge of all calls of a customer, private R2/KV storage, signed review page with Approve, a signed calls index (`GET /calls`) with a Call box, dial-out from the owner's phone via a keypad menu (STIR/SHAKEN-checked), US-only outbound rules and an hourly limit, optional email or push notice.

- Build kick-off: approving a review opens a pull request with a de-identified `BUILD-INSTRUCTIONS.md` in a builds repo (directly, or through an orchestrator via `APPROVAL_WEBHOOK_URL` and `POST /v1/github/pr {review_id}` in owner mode); privacy gate fails closed; example workflow that writes `BUILD-PLAN.md` with the Claude Code GitHub Action ([docs/calls.md](docs/calls.md#build-kick-off)).

- Boomi pack ([docs/boomi.md](docs/boomi.md), [boomi/](boomi/)): the two live processes (CTS Call Ingest, CTS Build Kickoff) as generic component XML, a standard-library import script with `--dry-run` and `--deploy`, offline tests in CI, and a step-by-step install guide.

### Changed

- Web demo restyled to match the author's portfolio: self-hosted Inter and JetBrains Mono (SIL OFL 1.1, licences in `web/public/fonts/`), the merged sample loads on open with the first requirement and its quote highlighted.

### Removed

- The `/about` page; `/about` now redirects to the portfolio case study.

- `/v1/github/inbox` and `/v1/github/archive`: GitHub holds code and instructions, never call transcripts. `/v1/github/pr` stays.

## [0.1.0] - 2026-12-04

First public release. Alpha.

### Added

- Requirements record format, JSON Schema v2 (`schema/requirements.schema.json`), including `call_number` on every quote and `call.calls_merged` for multi-call merges.
- Extraction prompt (`prompts/extract.md`) with EARS statements, MoSCoW priorities, testable acceptance criteria and a merge mode.
- TypeScript engine (`engine/`): extract with Claude (structured outputs, bring your own key), deterministic checks (each quote must be on the cited speaker's line at the cited timestamp; `#` header lines are never evidence), one retry with the failures, multi-call merge, Markdown renderer.
- CLI: `call-to-spec run | check | render`; default model `claude-opus-5-5`, overridable with `--model` or `CTS_MODEL`.
- Static web app (`web/`): precomputed samples without a key; your own calls with your key, called from the browser; quote highlighting; JSON/Markdown export.
- Stateless API for Cloudflare Workers (`api/`): `/v1/run`, `/v1/check`, `/v1/render`, `/v1/schema`, and GitHub helpers `/v1/github/inbox`, `/v1/github/pr`, `/v1/github/archive`.
- Python reference implementation (`python/`) with byte-for-byte parity tests against the TypeScript engine.
- Three fictional, staged sample calls and their precomputed runs (`samples/`).
- Offline test suite: parity, sample runs, CLI end to end against a local fake of the Anthropic API, API contract tests in-process.

[Unreleased]: https://github.com/jcallahanp/call-to-spec/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/jcallahanp/call-to-spec/releases/tag/v0.1.0
