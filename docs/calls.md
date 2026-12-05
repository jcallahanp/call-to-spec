# Automatic call recording (optional)

**Alpha.** Turn ordinary phone calls into a checked spec with no steps after hanging up:

```mermaid
flowchart LR
  C["Phone call<br/>(Twilio, two channels,<br/>recording notice)"] --> W1["Worker<br/>/twilio/recording"]
  W1 --> O["Your orchestrator<br/>(optional, e.g. Boomi)"]
  O --> I["/v1/calls/ingest<br/>store, transcribe, run"]
  I --> N["/v1/calls/notify<br/>email: review link<br/>+ questions draft"]
  N --> R["/review/:id<br/>signed link, Approve"]
  R --> B["Build kick-off<br/>PR with BUILD-INSTRUCTIONS.md<br/>(no names, no quotes)"]
```

1. **Call.** Either you call a customer through the Worker (`POST /v1/calls/dial {to}`: Twilio rings your phone, then the customer), or the customer calls your Twilio number and it is forwarded to your phone. Both hear a recording notice first. The call is recorded in two channels: you on one, the customer on the other, so speaker labels come from the channel, not from guessing.
2. **Recording ready.** Twilio posts to `/twilio/recording` (signature checked). The Worker forwards the event to `RECORDING_WEBHOOK_URL` if you set one (your orchestrator then drives the next steps), or runs them itself. A ready-made Boomi orchestrator is in [boomi.md](boomi.md).
3. **Ingest.** `POST /v1/calls/ingest {call_sid, recording_sid}` downloads the recording by its SID from your Twilio account, transcribes each channel with Deepgram, stores a transcript in the engine's format (`[hh:mm:ss] Name: text`), then deletes Twilio's copy of the audio. By default no audio is kept anywhere; set `KEEP_RECORDINGS=true` to keep it in your store. It then builds one spec over all of this customer's calls (up to the last 6, oldest first): when the previous spec passed, only the new call is merged onto it (one model call); otherwise the whole pipeline runs. It stores the record, `SPEC.md` and the questions draft. It returns a summary with `passed`, `failures` and a signed review link.
4. **Notify.** `POST /v1/calls/notify {review_id}` emails you the review link and the open-questions draft (Cloudflare Email `send_email` binding), or, without email, sends only the link to an ntfy topic.
5. **Review.** `/review/<id>?exp=..&sig=..` shows the spec, the open questions, the draft email and the transcripts with every quote highlighted, and an **Approve** button. Links are HMAC-signed with `REVIEW_SECRET` and expire after 14 days.

You decide who is recorded and you are responsible for consent. Laws differ by place (some require every party's consent); the built-in notice is a start, not legal advice. Change it with `RECORDING_NOTICE`.

## Calls index

`GET /calls?sig=<sig>` lists every ingested call, newest first: date, customer, call number, duration, passed or needs review, number of requirements and open questions, approval, and a fresh signed link to each review page. It is a plain, phone-friendly page meant to be bookmarked.

The `sig` is an HMAC of a fixed label with `REVIEW_SECRET`, so the link does not expire; anyone with it can read the index. Revoke it (and every review link) by rotating `REVIEW_SECRET`. Without a valid `sig` the page answers `403`. Make your link with the exported helper:

```sh
node --import tsx -e 'import("./api/src/calls.ts").then(async (c) => console.log(await c.callsLink(new Request("https://x/"), { REVIEW_SECRET: process.env.REVIEW_SECRET, PUBLIC_URL: "https://<your-worker>" })))'
```

The notify step is optional: the index is enough for most people.

### Starting a call

Two ways, both recorded with the notice, both ending in the normal flow:

- **Call box** on the `/calls` page: type the customer's number and press **Call**. The form posts to the same signed URL (same origin only; the owner secret never appears in the page). Twilio rings your phone (`OWNER_PHONE`); when you answer, it dials the customer. The page shows "Ringing your phone…" or the reason it could not call.
- **From your phone:** call your Twilio number from `OWNER_PHONE`. You hear "Enter the number to call, then press pound"; key the number and `#`, and it is dialled. Caller ID can be spoofed, so this menu needs the carrier's STIR/SHAKEN "passed" attestation (`StirVerstat` `TN-Validation-Passed-*`); set `OWNER_DIAL_STIR=off` only if your carrier does not attest. Any other caller is forwarded to you as before.

Outbound rules, so the page cannot be used for toll fraud:

- North American numbers only (`+1`), and only the regions in `DIAL_REGIONS` (default `US`; `US,CA` adds Canada). Caribbean `+1` countries, premium `900`/`976`, N11 and other short codes, and invalid area or exchange codes are refused, as are your own numbers.
- At most `DIAL_MAX_PER_HOUR` calls per hour (default 10).

## Customers

Calls are grouped by the customer's phone number. Map a number to a customer once:

```sh
curl -s $API/v1/contacts -H "authorization: Bearer $REVIEW_SECRET" -H "content-type: application/json" \
  -d '{"phone":"+15551234567","name":"Dana Ruiz","slug":"larkspur"}'
```

`name` labels the customer's channel in transcripts. Unknown numbers become `unknown-<last 4 digits>`.

## Storage

Everything lives in storage bound to the Worker and is only read through it:

| Key | What | Kept |
|---|---|---|
| `recordings/<CallSid>.wav` | two-channel audio, only with `KEEP_RECORDINGS=true` | 90 days (set the lifecycle rule below; on KV a TTL is set) |
| `transcripts/<CallSid>.txt` | transcript | until you delete it |
| `calls/<CallSid>.json` | direction, customer number, which channel is you | until you delete it |
| `contacts/<phone>.json` | number → customer | until you delete it |
| `customers/<slug>/calls.json`, `latest.json` | the customer's calls, latest review | until you delete it |
| `reviews/<id>.json` | record, SPEC, questions, check results, approval | until you delete it |

Use an R2 bucket bound as `STORE` (recommended) or a KV namespace bound as `STORE_KV` (KV values are capped at 25 MB, about 13 minutes of two-channel audio; with `KEEP_RECORDINGS=true`, longer recordings are transcribed but not kept). Never turn on public access for the bucket. If you keep recordings on R2, add the 90-day rule:

```sh
npx wrangler r2 bucket lifecycle add <bucket> delete-recordings recordings/ --expire-days 90
```

## Build kick-off

Approving a review can start the build. The Worker writes `BUILD-INSTRUCTIONS.md` from the approved record and opens a pull request in `BUILDS_REPO` on branch `build/<customer-id>-<date>`, file `builds/<customer-id>/BUILD-INSTRUCTIONS.md`. A workflow in that repo (example: [examples/build-plan.yml](examples/build-plan.yml), Claude Code GitHub Action) reads it and commits `BUILD-PLAN.md` to the same pull request.

The builds repo gets instructions only. The file holds the summary, requirements (EARS statement, priority, acceptance criteria), constraints, assumptions and the open questions marked unresolved. It never holds quotes, speakers, transcript text, call timestamps, phone numbers, or the names of the customer or anyone on the call: the customer is `cust-` plus an HMAC of its slug. Model-written text is not trusted for this:

1. Names (participants, the contact, your `OWNER_NAME`, the customer's slug and company name), phone numbers and `hh:mm:ss` times are replaced.
2. Any field that repeats 6 or more words in a row of a transcript line (or a whole short line) is reworded by the model in one call; whatever still repeats is masked as `[…]`.
3. A final check over the whole file looks for all of the above again. If anything is left, nothing is sent and the review shows the error.

Commits are authored as `call-to-spec <call-to-spec@users.noreply.github.com>`. With `APPROVAL_WEBHOOK_URL` set, Approve only sends `{event: "approved", review_id}` to your orchestrator, which then calls `POST /v1/github/pr {review_id}` with the Bearer token. The `/calls` index and the review page link the pull request.

## Settings

Secrets (`npx wrangler secret put NAME`), all optional until you use the feature:

| Name | For |
|---|---|
| `REVIEW_SECRET` | `Authorization: Bearer` for `/v1/calls/*` and `/v1/contacts`; signs review links. A long random string. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_NUMBER` | Your Twilio account and number (E.164). |
| `OWNER_PHONE` | Your phone (E.164): rung first on outbound calls, target of inbound calls. |
| `DEEPGRAM_API_KEY` | Transcription. |
| `ANTHROPIC_API_KEY` | The pipeline, server side (the stateless routes still take the key per request). |
| `RECORDING_WEBHOOK_URL`, `RECORDING_WEBHOOK_AUTH` | Optional orchestrator. The Worker POSTs `{recording_sid, call_sid, duration, channels}` with `Authorization: <RECORDING_WEBHOOK_AUTH>`. |
| `BUILDS_REPO`, `BUILDS_GITHUB_TOKEN` | Optional build kick-off: `owner/name` of a private repo for build instructions, and a fine-grained token for that repo only (Contents and Pull requests: read and write). `BUILDS_BASE` picks the base branch (default: the repo's default). |
| `APPROVAL_WEBHOOK_URL`, `APPROVAL_WEBHOOK_AUTH` | Optional orchestrator for approvals: the Worker POSTs `{event: "approved", review_id}` (auth falls back to `RECORDING_WEBHOOK_AUTH`). Without it, Approve opens the build PR itself. |
| `NTFY_URL`, `NTFY_TOKEN` | Optional push fallback (link only). Anonymous ntfy.sh publishing is rate-limited per IP, and Workers share IPs: use a free ntfy account's access token. |

Plain vars (`[vars]` in your own `wrangler.toml`, or secrets): `PUBLIC_URL` (the Worker's public origin, used to sign Twilio URLs; set it when the Worker sits behind a custom domain), `OWNER_NAME` (your label in transcripts), `RECORDING_NOTICE`, `DIAL_REGIONS`, `DIAL_MAX_PER_HOUR`, `OWNER_DIAL_STIR`, `KEEP_RECORDINGS` (`true` to keep audio; default: transcripts only), `MODEL`, `PROVIDER`, `BASE_URL`, `JSON_MODE`, `MERGE_PROVIDER`, `MERGE_MODEL`, `MERGE_BASE_URL` (model switch: [models.md](models.md); `PROVIDER_API_KEY` as a secret), `DEEPGRAM_MODEL`, `NOTIFY_EMAIL_TO`, `NOTIFY_EMAIL_FROM`.

Bindings in your own config (do not commit account IDs to a public fork):

```toml
[[r2_buckets]]
binding = "STORE"
bucket_name = "call-to-spec-private"

[[send_email]]            # needs Cloudflare Email Routing on a domain you own, and a verified destination
name = "MAILER"
destination_address = "you@example.com"
```

Twilio: set your number's Voice webhook to `POST https://<worker>/twilio/voice`. Twilio trial accounts can only call verified numbers and play a trial message first; fine for testing.

`/v1/run` and ingest stream a long model response; plan on the Workers Paid plan (see [self-hosting.md](self-hosting.md)).

## Endpoints

| Route | Auth | Body | Returns |
|---|---|---|---|
| `POST /v1/calls/dial` | Bearer | `{to}` | `{call_sid, status}` |
| `POST /v1/calls/ingest` | Bearer | `{call_sid, recording_sid}` | `{review_id, customer, call_number, calls_merged, passed, failures, requirements, open_questions, review_url}` |
| `POST /v1/calls/notify` | Bearer | `{review_id}` | `{sent: "email" \| "ntfy" \| "none"}` |
| `POST /v1/calls/alert` | Bearer | `{message}` | `{sent}` (for an orchestrator's error path; no call content) |
| `POST /v1/contacts` | Bearer | `{phone, name, slug?}` | `{slug, name}` |
| `POST /v1/github/pr` (owner mode: no `x-github-token`) | Bearer | `{review_id}` of an approved review | `{url, number, branch, customer_id, at, existing}`; idempotent |
| `POST /twilio/voice`, `/twilio/bridge`, `/twilio/owner-dial`, `/twilio/recording` | Twilio signature | Twilio form | TwiML / 204 |
| `GET /calls` | signed link (no expiry) | – | HTML index of calls with a Call box |
| `POST /calls` | same signed link, same origin | form `to` | 303 back to the index (ringing or error) |
| `GET`, `POST /review/:id` | signed link | – | HTML page / approve |

Routes answer `501` until their settings exist.
