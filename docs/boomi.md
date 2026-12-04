# Boomi pack

**Roadmap: not built yet.** This page describes the planned design so you know what to expect. The exported components and a setup guide will be added in a later release.

## What it is

An optional pack of Boomi integration components that orchestrates the call-recording flow ([calls.md](calls.md)) in your own Boomi account: when a recorded call ends, Boomi drives ingest, checks the result, and sends the review notice, with error handling and retries.

You need your own Boomi account and your own call-to-spec API deployment ([self-hosting.md](self-hosting.md)) with call recording configured. Keys stay in the Worker's secrets; Boomi only holds the `REVIEW_SECRET` bearer token (as an encrypted value).

## Design

One HTTP client connection, pointed at your API, plus a web service listener. Boomi talks to nothing else: the API talks to Twilio, Deepgram, the model and email. That keeps it to a single connection.

```mermaid
flowchart LR
  T["Worker /twilio/recording<br/>(RECORDING_WEBHOOK_URL)"] --> L["Boomi listener"]
  L --> I["ingest<br/>POST /v1/calls/ingest"]
  I --> D{"passed?"}
  D -- yes --> N["notify<br/>POST /v1/calls/notify"]
  D -- no --> N2["notify, marked needs review"]
  I -. error .-> E["retry, then alert"]
```

Steps:

1. **listen** – receive `{recording_sid, call_sid, duration, channels}` from the Worker.
2. **ingest** – `POST /v1/calls/ingest`; the API stores, transcribes and runs the pipeline over all of this customer's calls.
3. **decide** – branch on `passed`.
4. **notify** – `POST /v1/calls/notify`; you get the signed review link and the open-questions draft.

Call data never passes through GitHub; Boomi only sees IDs and the summary.
