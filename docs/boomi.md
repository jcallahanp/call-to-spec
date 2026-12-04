# Boomi pack: install guide

An optional pack of Boomi components that orchestrates the call-recording flow ([calls.md](calls.md)) from your own Boomi account. The pack is in [`boomi/`](../boomi/): the component XML, an import script and offline tests.

- **CTS Call Ingest**: when a recorded call is ready, Boomi asks your Worker to ingest it (store, transcribe, build the spec), branches on whether the checks passed, logs the result and answers.
- **CTS Build Kickoff**: when you press **Approve** on a review page, Boomi asks your Worker to open the build pull request (de-identified `BUILD-INSTRUCTIONS.md`, see [calls.md](calls.md#build-kick-off)).

Boomi is optional. Without it, the Worker runs these steps itself. Use the pack when you want the runs in Boomi's process reporting (an audit trail with retries and failed runs you can see), or to extend the flow inside Boomi.

## What was tested, and what was not

| | |
|---|---|
| Tested | These exact components run in the author's Boomi account, on a Boomi-hosted cloud runtime (a Runtime Cloud attachment on a production cloud), PROD environment: a staged, fictional call went through **CTS Call Ingest** (run COMPLETE in 47 s) and its approval through **CTS Build Kickoff** (COMPLETE in 21 s, pull request opened). The XML in this folder is exported from those live components. |
| Tested | `boomi/import.py` against the same account, into a scratch folder: created all 8 components, a second run updated them (no duplicates), and every imported component matched the live one apart from its ids. Then deleted. |
| Not tested | A second Boomi account. A local runtime (an Atom on your own server). `import.py --deploy` end to end (it uses the same Platform API calls the author's deploy scripts use, but this script's deploy path has not run against a live account). |

If something here does not match your account, please open an issue.

## How it fits

```mermaid
flowchart LR
  T["Twilio<br/>recorded call"] --> W["Worker<br/>/twilio/recording"]
  W -- "POST {call_sid, recording_sid}<br/>Basic auth" --> L["Boomi<br/>CTS Call Ingest<br/>(/ws/simple/executeCtsRecording)"]
  L -- "POST /v1/calls/ingest<br/>Bearer REVIEW_SECRET" --> W2["Worker<br/>store, transcribe, spec"]
  R["Review page<br/>Approve"] -- "POST {event, review_id}" --> K["Boomi<br/>CTS Build Kickoff<br/>(/ws/simple/executeCtsApproval)"]
  K -- "POST /v1/github/pr {review_id}" --> W3["Worker<br/>opens the build PR"]
```

Boomi only ever talks to your Worker, through **one** HTTP connection. Your Twilio, Deepgram, Anthropic and GitHub keys stay in the Worker's secrets. Boomi holds one secret, the Worker's `REVIEW_SECRET` as an encrypted environment extension. Only ids and a one-line summary (customer slug, passed or not, counts) pass through Boomi; no transcripts, quotes or audio.

## The components

| # | Name | Type | What it does |
|---|---|---|---|
| 1 | CTS Gateway | Connection, HTTP Client | Base URL = your Worker. No auth on the connection (the header is set per request). Read timeout 5 min. **The only connection: one connection licence.** |
| 2 | CTS Call Secrets | Process Property | `Worker Bearer` (password type, no default). You set it per environment. |
| 3 | CTS Recording Listener | Operation, Web Services Server (Listen) | Object `ctsRecording`, single JSON in and out. |
| 4 | CTS Ingest Call | Operation, HTTP Client (Send) | `POST v1/calls/ingest`, header `Authorization` from a document property. Returns error responses as documents. |
| 5 | CTS Call Ingest | Process | Listener → Try/Catch (retry once) → read event (Groovy) → set `Authorization` → ingest → read result → Decision "passed?" → Notify (INFO or WARNING) → respond. Catch: log, then an Exception shape so the run ends in ERROR. |
| 6 | CTS Approval Listener | Operation, Web Services Server (Listen) | Object `ctsApproval`. |
| 7 | CTS Open Build PR | Operation, HTTP Client (Send) | `POST v1/github/pr`, header `Authorization`. |
| 8 | CTS Build Kickoff | Process | Listener → Try/Catch (retry once) → read event → set `Authorization` → open PR → read result → Notify → respond. Catch: log, Exception. |

`boomi/manifest.json` lists the import order. In the XML, references between components are written `{{ID:<name>}}` and the Worker URL `{{WORKER_URL}}`; the import script fills them in.

## What changes with Boomi

Without Boomi, the Worker ingests a call and then calls its own notify step (email or ntfy push with the review link, if you configured one). With Boomi wired in (step 6), the Worker only forwards the event, and **CTS Call Ingest does not call `/v1/calls/notify` or `/v1/calls/alert`**: this matches the author's setup, where the bookmarked `/calls` index replaced per-call pushes.

- New calls: open your `/calls` page (see [calls.md](calls.md#calls-index)).
- Failures: a failed run ends in ERROR in Boomi's **Process Reporting** (and Boomi's own alerting, if you subscribe to process errors). The Worker sends no alert.
- Want the push back? Add a Connector shape after the "Checks passed?" branches that POSTs `{review_id}` to `v1/calls/notify` (a new HTTP operation on **CTS Gateway**, same `Authorization` header), and one on the Catch path to `v1/calls/alert` with `{message}`. Same connection, so no extra licence.

## Before you start

1. **Your Worker, with call recording working without Boomi.** Follow [self-hosting.md](self-hosting.md) and [calls.md](calls.md): storage binding (`STORE` R2 bucket or `STORE_KV` KV namespace), `REVIEW_SECRET`, Twilio, Deepgram and Anthropic secrets, your Twilio number's Voice webhook set to `POST https://<worker>/twilio/voice`. Make one test call and check it appears on your `/calls` page. Debug the Worker first; adding Boomi afterwards changes who drives the steps (see [What changes with Boomi](#what-changes-with-boomi)). For the build kick-off, also set `BUILDS_REPO` and `BUILDS_GITHUB_TOKEN`.
2. **A Boomi account** where you can build and deploy integration processes with a **web services listener** (Web Services Server connector). Training and trial accounts can do this; check **Settings > Licensing** for your edition.
3. **A runtime that the Worker can reach over public HTTPS**, attached to an environment:
   - Tested: a **Boomi-hosted cloud runtime** (a Runtime Cloud attachment). Its listener host looks like `https://c01-usa-east.integrate.boomi.com` (the `c0N` and region vary).
   - Not tested: your own Atom. It works only if its Shared Web Server is reachable from the internet with a valid HTTPS certificate (Cloudflare Workers will not call a private IP or a self-signed certificate).
4. **One free connection licence** in the class of that environment (Production or Test). See **Settings > Licensing**; deploying the process that uses `CTS Gateway` takes one. In the author's account, the two listener operations did not take a licence (the Licensing page was unchanged after deploy); check yours.
5. **For the import script:** Python 3.9 or newer (standard library only), and a **Platform API token**: **Settings > Account Information and Setup > Platform API Tokens > Add Token**. The user needs the API access privilege.

## Step 1: dry run (no account needed)

From a clone of this repo:

```sh
python3 boomi/import.py --dry-run
```

It checks that all 8 XML files are valid, that every reference resolves, and prints what it would create. It makes no network calls. Expected last lines: the 8 components, then "before the real run, set: ..." listing the variables you have not set yet.

## Step 2: import the components

```sh
export BOOMI_ACCOUNT_ID='yourcompany-AB12CD'          # Settings > Account Information
export BOOMI_USERNAME='you@example.com'               # the user the token belongs to
read -rs BOOMI_API_TOKEN && export BOOMI_API_TOKEN   # paste the Platform API token (Before you start, item 5); not echoed, not in history
export CTS_WORKER_URL='https://call-to-spec-api.<you>.workers.dev'   # no trailing slash
python3 boomi/import.py
```

It finds or creates a folder **Call-to-Spec** directly under your account's top folder (a same-named folder deeper in the account is never used; `--folder NAME`, `--folder-id ID` or `--parent-folder-id ID` choose another place), and prints the folder's full path. It then creates the 8 components in order and prints their ids. They are also saved to `boomi/ids.local.json` (git-ignored). Running it again updates the components with the same names in that folder instead of creating duplicates.


### Without the script

- **Platform API by hand:** for each file in `boomi/components/` in the order of `manifest.json`, replace `{{WORKER_URL}}` with your Worker URL and each `{{ID:<name>}}` with the id Boomi returned for that component, add `folderId="<your folder id>"` to the `<bns:Component` element, then `POST` it to `https://api.boomi.com/api/rest/v1/<account>/Component` with `Content-Type: application/xml` and Basic auth `BOOMI_TOKEN.<username>:<token>`. That is all the script does.
- **In the Build UI:** create the components from the table above. The settings that matter: the connection URL and the 5-minute read timeout; the two HTTP operations (POST, content type `application/json`, path element `v1/calls/ingest` or `v1/github/pr`, a request header `Authorization` marked as a replacement variable, "Return HTTP Errors" and "Return HTTP Responses" on); the two Web Services Server operations (Execute, single JSON in and out, object `ctsRecording` / `ctsApproval`); the process property `Worker Bearer` (password). The Groovy scripts and every shape setting are readable in the process XML (`05-cts-call-ingest.xml`, `08-cts-build-kickoff.xml`; the `<script>` elements). This is slower and easy to get subtly wrong; prefer the script.

## Step 3: deploy both processes

In Boomi: **Deploy > Packaged Components > Create Packaged Component**, choose **CTS Call Ingest**, create the package, then **Deploy** it to your environment. Repeat for **CTS Build Kickoff**. The connection and operations are included automatically.

Or let the script do it. The environment id is shown in **Manage > Runtime Management** when you select the environment (Environment ID):

```sh
python3 boomi/import.py --deploy <environment-id>
```

## Step 4: set the Worker Bearer

The processes send `Authorization: Bearer <REVIEW_SECRET>` to your Worker. Set the value only as an encrypted environment extension, never as a default in the component:

**Manage > Runtime Management**, select your environment, **Environment Extensions > Process Properties > CTS Call Secrets > Worker Bearer**: clear "Use Default", enter `Bearer ` followed by your Worker's `REVIEW_SECRET` (one space after `Bearer`), **Save**.

Extensions appear only after a process that uses the property is deployed (step 3). With the script, you can instead run step 3 with the secret in the environment; it sets the extension and does not print it. The `BOOMI_*` and `CTS_WORKER_URL` variables from step 2 must still be set, and each run re-imports (updates) the 8 components and creates new packages and deployments; that is harmless, but run it once rather than repeatedly:

```sh
read -rs CTS_REVIEW_SECRET && export CTS_REVIEW_SECRET
python3 boomi/import.py --deploy <environment-id>
```

## Step 5: listener URL and credentials

1. **Manage > Runtime Management**, select your runtime (for a cloud: your attachment), open **Shared Web Server**.
2. Note the **base URL** (for a cloud runtime something like `https://c01-usa-east.integrate.boomi.com`). Your listener URLs are:
   - `<base>/ws/simple/executeCtsRecording`
   - `<base>/ws/simple/executeCtsApproval`
3. Under **User Management**, take the user name (your account id plus a suffix, like `yourcompany-AB12CD.XYZ123`) and **generate a token**. Store it like a password.

Check that the listener is up (no Worker involved yet):

```sh
curl -s -o /dev/null -w '%{http_code}\n' -X POST '<base>/ws/simple/executeCtsRecording'
# 401: the Shared Web Server is reachable and wants credentials (it answers 401 for any path, so this does not prove the process is deployed)
curl -s -u '<user>:<token>' -X POST -H 'Content-Type: application/json' -d '{}' '<base>/ws/simple/executeCtsRecording'
# HTTP 500 with "need call_sid CA... and recording_sid RE...": the process ran and rejected a bad event (good).
# Process Reporting shows this run as ERROR; that is the designed error path.
```

## Step 6: point the Worker at Boomi

Set three secrets on your Worker. `<base>` is the base URL from step 5, including `https://`:

```sh
cd api
printf '%s' '<base>/ws/simple/executeCtsRecording' | npx wrangler secret put RECORDING_WEBHOOK_URL
printf '%s' '<base>/ws/simple/executeCtsApproval'  | npx wrangler secret put APPROVAL_WEBHOOK_URL
printf 'Basic %s' "$(printf '%s' '<user>:<token>' | base64 -w0)" | npx wrangler secret put RECORDING_WEBHOOK_AUTH
```

(`base64 -w0` is GNU; on macOS use `base64` without `-w0`.) Add `-c <your wrangler.toml>` if you deploy with your own config. The approval call reuses `RECORDING_WEBHOOK_AUTH`; set `APPROVAL_WEBHOOK_AUTH` only if it differs.

Now the chain is: Twilio → Worker `/twilio/recording` → Boomi **CTS Call Ingest** → Worker `/v1/calls/ingest`, and Approve → Boomi **CTS Build Kickoff** → Worker `/v1/github/pr`. Twilio's settings do not change: it still calls only your Worker.

To go back to running without Boomi, delete `RECORDING_WEBHOOK_URL` and `APPROVAL_WEBHOOK_URL` (`npx wrangler secret delete ...`).

## Step 7: test with a staged call

Use a fictional conversation, with a second phone you control (or a colleague who agrees to be recorded):

1. Start a call from your `/calls` page (Call box) to the second phone, or call your Twilio number. Talk for a minute through a made-up request ("we need a nightly export of orders to our warehouse system...").
2. Hang up. Within about a minute, **Manage > Process Reporting** shows a **CTS Call Ingest** run. Expect COMPLETE after 30-120 s (the Worker transcribes and runs the model while Boomi waits). Its log has a line `ingest: customer ..., passed=true, N requirement(s), ...`.
3. Reload `/calls`: the call is listed with a review link.
4. Open the review and press **Approve** (needs `BUILDS_REPO` and `BUILDS_GITHUB_TOKEN`). Process Reporting shows **CTS Build Kickoff** COMPLETE in about 20 s; its process log has a line `build-pr: opened <pull request URL> branch build/cust-...`, and `/calls` links the PR.

## Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| `import.py`: "Boomi said 401" | Wrong account id, user or token, or the token belongs to another user. The user name is your sign-in email; the account id is the one in **Settings > Account Information**. |
| `import.py`: HTTP 403 | The user lacks API access or the privilege to build components in that folder. |
| Deploy fails: connection licences exceeded | No free licence in that environment class. Free one, or deploy to an environment of the other class (Test vs Production). |
| Listener answers 404 (or an error that no process listens there) | The process is not deployed to the environment attached to this runtime, the URL path is mistyped (`executeCtsRecording`, `executeCtsApproval`), or the runtime is a different one than the base URL you used. |
| Listener answers 401 with credentials | Shared Web Server user or token wrong, or the token was regenerated. Generate a new one and update `RECORDING_WEBHOOK_AUTH`. |
| Run ERROR: `ingest: empty response (HTTP error ...)` or `API error: send Authorization: Bearer <REVIEW_SECRET>` | The Worker refused the call: the `Worker Bearer` extension is missing, lacks the `Bearer ` prefix, or does not match the Worker's `REVIEW_SECRET`. Fix it in step 4 (no redeploy needed). |
| Run ERROR: `API error: ...` with another message | The Worker's own error (Twilio, Deepgram, model, storage). Check the Worker as in [calls.md](calls.md); the same call works without Boomi when you delete `RECORDING_WEBHOOK_URL`. |
| No Boomi run after a call | `RECORDING_WEBHOOK_URL` not set or wrong; or Twilio did not reach `/twilio/recording` (Twilio Console > Monitor > Logs). |
| Run times out | The connection's read timeout is 5 minutes; ingest of a long call or a slow model can exceed it. Raise it in **CTS Gateway**. The Worker forwards the event in the background and does not wait for Boomi; in tests Boomi kept running after the Worker's connection closed. |
| CTS Build Kickoff run ERROR: `API error: ... x-github-token ...` | The `Authorization` header was empty (Worker Bearer not set in this environment), so the Worker treated the call as a bring-your-own-key request. Set Worker Bearer (step 4). |
| The review page or `/calls` works but Approve does nothing | `APPROVAL_WEBHOOK_URL` points at the wrong listener, or **CTS Build Kickoff** is not deployed. Check Process Reporting for an ERROR run. |

## Remove it

Delete the Worker secrets from step 6 (the Worker goes back to running the steps itself), undeploy both processes (**Deploy > Deployments**), then delete the folder's components. Generate a new Shared Web Server token if you shared the old one.
