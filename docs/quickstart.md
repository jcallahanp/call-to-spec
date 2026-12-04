# Quickstart

Every command below is meant to be copied and pasted as is. They were run on a fresh clone on Linux with Node.js 24.

## 0. What you need

- Node.js 24 (the version in `.nvmrc`; 22 also works) and npm. Check: `node --version`.
- git.
- For real runs only: an Anthropic API key from https://console.anthropic.com/settings/keys. Runs are billed to your Anthropic account (about $0.10-$0.50 per call; see the README).
- Optional: Python 3.10+ for the Python reference implementation and its tests.
- Optional: a Cloudflare account to deploy the API.

## 1. Get the code and install

```sh
git clone https://github.com/jcallahanp/call-to-spec.git call-to-spec
cd call-to-spec
npm ci
```

`npm ci` installs all three packages (`engine`, `web`, `api`) from the committed `package-lock.json`.

## 2. Check that everything works (offline, free)

```sh
npm test
```

This runs the engine tests (checks, renderer, parity with the Python reference, the CLI end to end against a local fake of the Anthropic API) and the API contract tests. No key and no network needed.

Everything, including typecheck, Python tests and the builds:

```sh
make test
```

## 3. Try the checks on a shipped sample (offline, free)

```sh
npm run cli -- check samples/runs/larkspur-1/requirements.json samples/staged-call-01.txt
```

Expected output:

```json
{
  "passed": true,
  "failures": []
}
```

Now break it on purpose: edit one `"quote"` in a copy of the file and run `check` again. You'll see `quote not found in call 1 transcript` and exit code 2.

## 4. Run on a call with your key

```sh
export ANTHROPIC_API_KEY=your-key-here
npm run cli -- run samples/staged-call-01.txt
```

Instead of `export`, you can copy `.env.example` to `.env` and put the key there; the CLI reads `.env` from the current directory. Never commit `.env` (it is in `.gitignore`).

Progress goes to stderr:

```
model claude-opus-5-5; 1 call(s); about 1-2 minutes per call
call 1 attempt 1: all checks passed (68.1s)
```

Files written to `out/staged-call-01/`: `requirements.json`, `checks.json`, `SPEC.md`, `OPEN-QUESTIONS.md`.

Exit codes: `0` all checks passed, `2` checks still failed after one retry (files are written anyway; review them), `64` usage error (for example no key), `1` any other error (for example the API rejected the key).

### Merge a follow-up call

List the calls oldest first. Call 1 is extracted, then call 2 is merged into the same record:

```sh
npm run cli -- run samples/staged-call-01.txt samples/staged-call-02.txt --out out/larkspur
```

### Use another model

```sh
npm run cli -- run samples/staged-call-03.txt --model claude-sonnet-5-5
```

or `export CTS_MODEL=claude-sonnet-5-5`. The flag wins over the variable. The model must support adaptive thinking and structured outputs (`output_config.format`).

### Your own transcripts

One file per call, plain text, one utterance per line:

```
[00:00:05] Alex Rivera: Thanks for making time. What's breaking?
[00:00:26] Dana Ruiz: Our online orders land in Shopify, but inventory lives in NetSuite.
```

Lines starting with `#` are notes: the web app hides them and the checks never accept a quote from them. Timestamps can be `m:ss`, `mm:ss` or `hh:mm:ss`, but must match what the model will cite, so keep them as your meeting tool exports them.

## 5. Web app

```sh
npm run web
```

Open http://127.0.0.1:4173 and press "Show result" to see a precomputed sample. Click a requirement to highlight its quote in the transcript. Under "Use your own call", paste transcripts and your key; the browser calls Anthropic directly.

Build the static files for hosting:

```sh
npm run build -w call-to-spec-web
```

Upload `web/dist/` to any static host. See [self-hosting.md](self-hosting.md).

## 6. API on Cloudflare Workers

```sh
npx wrangler login
npm run deploy -w call-to-spec-api
```

Wrangler prints your URL, `https://<your-worker>.workers.dev` (Worker name plus your account's subdomain). Try it (free, no key):

```sh
curl https://<your-worker>.workers.dev/
```

Run locally instead of deploying: `npm run dev -w call-to-spec-api` (serves on http://127.0.0.1:8787). Endpoints: [api.md](api.md).

## 7. Python reference (optional)

```sh
cd python
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/pytest -q
```

Real run with the Python version (same prompt, schema and checks):

```sh
.venv/bin/python -m pipeline.run ../samples/staged-call-01.txt --out ../out/py-call-01
```

The default backend (`--backend api`) uses `ANTHROPIC_API_KEY`; `--model <id>` or `CTS_MODEL` picks the model. `--backend cli` uses a local Claude Code install instead of an API key, and only when you pass it explicitly.
