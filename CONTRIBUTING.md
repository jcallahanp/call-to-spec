# Contributing

Thanks for helping. Bug reports, fixes, new sample calls and documentation improvements are all welcome. Please follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Setup

You need Node.js 24 (see `.nvmrc`; `nvm use` picks it up), npm, git, and Python 3.10+ if you touch the Python reference.

```sh
git clone https://github.com/jcallahanp/call-to-spec.git call-to-spec
cd call-to-spec
make install        # npm ci + python/.venv
```

Without make:

```sh
npm ci
python3 -m venv python/.venv && python/.venv/bin/pip install -r python/requirements.txt
```

No API key is needed for development. All tests are offline: the CLI and API tests use a local fake of the Anthropic API.

## Repository layout

| Path | What |
|---|---|
| `schema/`, `prompts/` | Source of truth for the record format and the prompt. `engine/scripts/gen.mjs` copies them into the engine (run automatically). |
| `engine/` | TypeScript core and CLI (npm workspace `call-to-spec`). |
| `web/` | Static web app (workspace `call-to-spec-web`). |
| `api/` | Cloudflare Worker (workspace `call-to-spec-api`). |
| `python/` | Python reference implementation and its tests. |
| `samples/` | Fictional staged calls; `samples/runs/` holds precomputed runs used by the web app and tests. |
| `fixtures/` | Frozen records used by the tests. |
| `docs/` | Documentation. |

## Tests

| Command | Runs |
|---|---|
| `npm test` | Engine tests (parity with Python, sample runs, CLI end to end) and API contract tests. |
| `npm run typecheck` | `tsc --noEmit` for engine, web and API. |
| `npm run build` | Engine `dist/`, web `dist/`, API dry-run bundle. |
| `cd python && .venv/bin/pytest -q` | Python tests. |
| `make test` | All of the above. CI runs the same steps. |

### Parity between Python and TypeScript

`engine/test/py-parity.json` holds the Python output for a set of good and deliberately broken records. The TypeScript tests require identical results. If you change checks or rendering, change both implementations, then regenerate and commit the file:

```sh
cd python && .venv/bin/python tests/parity_dump.py > ../engine/test/py-parity.json
```

`python/tests/test_samples_and_parity.py` fails if you forget.

## Making a change

1. Open an issue first for anything bigger than a small fix, so we can agree on the approach.
2. Branch from `main`, keep the change focused, add or update tests.
3. Run `make test` (or the commands above).
4. Update docs and add a line under `[Unreleased]` in `CHANGELOG.md` for user-visible changes.
5. Open a pull request and fill in the template.

Changes to the schema or the prompt affect every result. Explain why in the PR, and show that the sample runs still pass the checks (or regenerate them, see below).

### Commit style

[Conventional Commits](https://www.conventionalcommits.org/): `type(scope): summary` in the imperative, under 72 characters.

```
feat(cli): add --json flag to check
fix(checks): accept h:mm:ss timestamps
docs(api): document the archive endpoint
test(engine): cover merge with three calls
```

Types: `feat`, `fix`, `docs`, `test`, `refactor`, `chore`, `ci`. Scopes: `engine`, `cli`, `checks`, `web`, `api`, `python`, `schema`, `prompt`, `samples`, `docs`.

## Adding a sample call

Samples must be **fictional and staged**. Never add a real call, a real customer, or real people's names, even with permission.

1. Write the transcript as `samples/staged-call-NN.txt`:
   - Start with `#` header lines saying it is a staged, fictional call, plus customer, date, call number and participants.
   - One utterance per line: `[hh:mm:ss] Name: text`.
   - Make it useful: include at least one thing the pipeline should catch (a corrected number, a vendor suggestion the customer does not confirm, a topic nobody covers).
   - Use `Alex Rivera (Solutions Engineer, vendor)` as the vendor-side speaker for consistency.
2. Run it with your own key and check it passes:

   ```sh
   npm run cli -- run samples/staged-call-NN.txt --out samples/runs/<id>
   ```

   For a follow-up call, list the earlier call(s) first.
3. Commit `requirements.json`, `checks.json`, `SPEC.md` and `OPEN-QUESTIONS.md` from `samples/runs/<id>/`.
4. Add the run to the list in `engine/test/samples.test.ts` and `python/tests/test_samples_and_parity.py`, and, if it should appear in the web app, to `web/build.mjs`.
5. Note in the PR which model produced the run and whether it needed a retry.

## Reporting bugs and security issues

Bugs: open an issue with the bug template. Security problems: do not open a public issue; see [SECURITY.md](SECURITY.md).

## License

By contributing you agree that your contribution is licensed under the [MIT License](LICENSE).
