# Models: choosing who does the extraction

The engine sends one prompt per call step (call 1 = extract; each later call = merge onto the previous record) and then
checks the answer with plain code ([checks.md](checks.md)). Which model answers is a switch. The checks, the one retry with
the failure list, rendering and the API stay the same whatever you pick.

| provider | what it calls | key | where it runs |
|---|---|---|---|
| `anthropic` (default) | Claude, Messages API, structured outputs | `ANTHROPIC_API_KEY` | CLI, web app, Worker |
| `openai-compatible` | any `/v1/chat/completions` server | `CTS_API_KEY` (optional) | CLI, Worker, library |
| `claude-code` | local `claude -p` with your Claude Code login | none (CLI login) | CLI and eval only (Node) |

## Selecting a provider

CLI flags beat environment variables, which beat defaults. `./.env` may hold the same variables.

| flag | env | default |
|---|---|---|
| `--provider` | `CTS_PROVIDER` | `anthropic` |
| `--model` | `CTS_MODEL` | `claude-opus-5-5` (anthropic), `opus` (claude-code), none (openai-compatible: required) |
| `--base-url` | `CTS_BASE_URL` | none (openai-compatible: required, e.g. `http://127.0.0.1:8080/v1`) |
| `--json-mode` | `CTS_JSON_MODE` | `auto` |
| `--system-file` | `CTS_SYSTEM_FILE` | built-in prompt (`prompts/extract.md`) |
| `--user-template` | `CTS_USER_TEMPLATE` | `native` |
| `--merge-provider` | `CTS_MERGE_PROVIDER` | same as extract |
| `--merge-model` | `CTS_MERGE_MODEL` | same model if same provider, else that provider's default |
| `--merge-base-url` | `CTS_MERGE_BASE_URL` | same URL if same provider |

Examples:

```sh
# A fine-tuned model behind vLLM or llama.cpp extracts; Claude merges later calls.
call-to-spec run call1.txt call2.txt --provider openai-compatible --base-url http://127.0.0.1:8080/v1 \
  --model my-student --merge-provider anthropic

# Development on your Claude subscription through Claude Code (no API key).
CTS_PROVIDER=claude-code call-to-spec run call1.txt
```

`checks.json` records `provider` and `model` (and `merge` when merges use another model). Keys are never written.

## openai-compatible

Posts `{model, messages: [system, user], max_tokens}` to `<base-url>/chat/completions`, with `Authorization: Bearer
$CTS_API_KEY` if set. Tested against a local fake server (`engine/test/fake-openai.ts`); it follows the OpenAI chat
format that vLLM, llama.cpp `llama-server`, TGI, SGLang, Ollama and most hosted endpoints accept.

JSON modes:

- `schema`: sends `response_format: {type: "json_schema", json_schema: {name, schema, strict: false}}`, so servers with
  constrained decoding (vLLM, llama.cpp, SGLang, TGI) can only produce schema-shaped JSON.
- `prompt`: no `response_format`; the schema is appended to the system prompt and the reply is parsed as JSON. The
  checks validate it against the schema locally; schema failures go back to the model once, like any other failure.
- `auto` (default): `schema` first; if the server rejects `response_format` (HTTP 400, 404, 415, 422 or 501), `prompt`.

Replies may contain `<think>…</think>` blocks (Qwen3 and other reasoning models) or a code fence; both are stripped
before parsing. `finish_reason: "length"` is reported as a truncated output.

## claude-code

Runs `claude -p --output-format json --json-schema <schema>` with no tools, no MCP servers, no slash commands, no
settings files, in an empty temporary directory. `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` and `ANTHROPIC_BASE_URL` are
removed from the child's environment, so it always uses your Claude Code login (for example a Pro or Max subscription)
and never bills an API key by accident. `CTS_CLAUDE_BIN` points at another binary; `CTS_CLAUDE_TIMEOUT_MS` (default 15
minutes) limits one step. It needs Node's `child_process`, so it is not in the main entry point: the CLI and the eval
harness import `call-to-spec/claude-code`, which registers it.

## Library

```ts
import { run } from "call-to-spec";
await run([call1, call2], {
  provider: "openai-compatible", baseUrl: "http://127.0.0.1:8080/v1", model: "my-student",
  merge: { provider: "anthropic", apiKey: process.env.ANTHROPIC_API_KEY },
});
```

`registerProvider(name, fn)` adds your own provider: `fn` receives `{system, user, schema, model, baseUrl, apiKey, ...}`
and returns the parsed record.

## Worker (call recording)

The call-recording ingest reads its model from Worker settings ([calls.md](calls.md)): `PROVIDER` (`anthropic` or
`openai-compatible`), `MODEL`, `BASE_URL`, `PROVIDER_API_KEY` (secret, optional), `JSON_MODE`, and for merges
`MERGE_PROVIDER`, `MERGE_MODEL`, `MERGE_BASE_URL`. `ANTHROPIC_API_KEY` is needed only when a step uses `anthropic`.
The stateless `/v1/run` route stays bring-your-own Anthropic key. The optional build kick-off paraphrase (`build.ts`)
still uses Anthropic when `ANTHROPIC_API_KEY` is set.

## Evaluating a model

```sh
npm run eval -- --provider claude-code --set samples
npm run eval -- --provider openai-compatible --base-url http://127.0.0.1:8080/v1 --model my-student --set path/to/test.jsonl
```

Unit: **records** (one record = one call's output: call 1 is an extract step, each later call a merge step). Per record
the report gives: format valid on the first try (JSON that matches the schema), all checks passed on the first try, and
all checks passed after the one retry; plus the same split by extract and merge, and cases fully passed. A merge step is
counted as failed (and marked skipped) when an earlier call of the same case failed after its retry.

Sets (`--set`):

- `samples`: the three public sample runs (`larkspur-1`, `larkspur-1-2` with a merge, `bramble-1`).
- a `.jsonl` file, one case per line: `{"id", "transcript"}` or `{"id", "calls": [call1, call2, ...]}`, with an optional
  gold record in `label` (or `gold`, `merged_record`) and an optional `previous_record` (a passed record for calls
  1..n-1; then only call n is evaluated, as a merge step).
- a directory of `<name>.txt` transcripts with optional `<name>.label.json` gold records, or of `.jsonl` files.

Options: `--out <dir>` (default `out/eval/<provider>-<timestamp>`), `--limit <n>`, `--ids a,b`, `--jobs <n>` (parallel
cases, default 1), and every model flag above. Output: `report.json`, `report.md` and each final record as
`<case>.call<n>.json`.

## Matching a fine-tune's training prompt

A fine-tuned model does best on the exact prompt it was trained on. Two options change the extract prompt (not merge):

- `--system-file <path>`: the file's text becomes the system prompt, byte for byte. With `--json-mode prompt` nothing is appended to it, so include the schema yourself.
- `--user-template`: `native` (default) wraps the transcript in `<transcript call_number="N">` tags. `training` sends `Transcript (call N):` and a blank line, then the transcript. Any other value is a template with `{call_number}` and `{transcript}` (`\n` means a newline). A failed check adds the same retry text in every case. Merge steps always use the native message, so point them at another model with `--merge-provider`.
