# Boomi pack

Two Boomi processes that orchestrate call-to-spec's call recording from your own Boomi account: **CTS Call Ingest** (a recorded call is ready → ingest → passed?) and **CTS Build Kickoff** (a spec was approved → build pull request). One HTTP connection to your Worker, two web service listeners. Optional: without Boomi, the Worker runs the same steps itself.

**Install guide: [docs/boomi.md](../docs/boomi.md)** (requirements, import, deploy, secrets, wiring, a staged test call, troubleshooting, and what was and was not tested).

```sh
python3 boomi/import.py --dry-run        # no account needed: validates the pack, prints the plan
python3 boomi/import.py                  # imports into your account (env vars: see the guide)
python3 -m unittest boomi/test_pack.py   # offline tests (fake Platform API)
```

| File | What |
|---|---|
| `components/*.xml` | Component XML exported from the author's running processes, made generic: no account, folder or component ids, no URLs, no secrets. `{{ID:<name>}}` and `{{WORKER_URL}}` are filled in at import. |
| `manifest.json` | Import order, types and dependencies. |
| `import.py` | Creates or updates the components through the Boomi Platform API with your credentials (Python 3.9+, standard library only); `--deploy <environment-id>` also packages and deploys both processes. |
| `test_pack.py` | Offline tests: dry run, no account data in the XML, import order and reference resolution, re-run updates, deploy and the encrypted secret. |

Secrets: the only one Boomi holds is your Worker's `REVIEW_SECRET`, as an encrypted environment extension (`CTS Call Secrets` > `Worker Bearer`). The XML has no default value for it.
