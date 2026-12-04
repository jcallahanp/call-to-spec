# Python reference implementation

The first implementation of call-to-spec. It uses the same prompt (`../prompts/extract.md`), schema (`../schema/`), checks and Markdown templates as the TypeScript engine, and the tests require both to produce identical results. Use the TypeScript CLI for normal work; use this to cross-check changes or if you prefer Python.

```sh
cd python
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/pytest -q
```

Run (needs `ANTHROPIC_API_KEY`; model from `--model`, else `CTS_MODEL`, else `claude-opus-5-5`):

```sh
.venv/bin/python -m pipeline.run ../samples/staged-call-01.txt --out ../out/py-call-01
```

| File | What |
|---|---|
| `pipeline/extract.py` | Model call. Default `--backend api`: the Anthropic SDK with your key. `--backend cli` (explicit only): uses a local Claude Code install. |
| `pipeline/checks.py` | Deterministic checks (mirrored by `engine/src/checks.ts`). |
| `pipeline/render.py` | SPEC.md / OPEN-QUESTIONS.md (mirrored by `engine/src/render.ts`). |
| `pipeline/run.py` | Extract, check, retry once, merge, write files. |
| `pipeline/compare.py` | Compare several runs of the same call (stability). |
| `tests/parity_dump.py` | Writes `../engine/test/py-parity.json` for the TypeScript parity tests. |
