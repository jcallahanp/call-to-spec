# Boomi pack (coming soon)

**Status: not included yet.** This page describes the planned design so you know what to expect. The exported components and a setup guide will be added in a later release.

## What it is

An optional pack of Boomi integration components that runs call-to-spec on a schedule in your own Boomi account, so new call transcripts become spec pull requests without anyone running a command.

You need your own Boomi account and your own call-to-spec API deployment ([self-hosting.md](self-hosting.md)). Keys stay yours: the Anthropic key and the GitHub token are stored in your Boomi account and sent as request headers to your API.

## Design

One HTTP client connection, pointed at your API. Boomi talks to nothing else: the API does the model calls and the GitHub work. That keeps it to a single connection in Boomi.

```mermaid
flowchart LR
  S[Schedule] --> I["inbox<br/>POST /v1/github/inbox"]
  I --> R["run<br/>POST /v1/run"]
  R --> D{"decide<br/>passed?"}
  D -- yes --> P["PR<br/>POST /v1/github/pr"]
  D -- no --> F["PR marked needs review<br/>+ alert"]
  P --> A["archive<br/>POST /v1/github/archive"]
  F --> A
```

Steps:

1. **inbox** – list customers with new transcripts in `inbox/<customer>/` of your GitHub repository.
2. **run** – for each customer, send all its calls (oldest first) to `/v1/run`.
3. **decide** – branch on `passed`: a clean spec, or one flagged for human review.
4. **PR** – open a pull request with `SPEC.md`, `OPEN-QUESTIONS.md` and `requirements.json`.
5. **archive** – move the new transcripts to `processed/<customer>/` so they are not picked up again.

The same steps work from any scheduler (cron, GitHub Actions, another iPaaS). See [api.md](api.md#typical-orchestration).
