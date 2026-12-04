# Security

## No security guarantees

call-to-spec is alpha software provided "as is" under the MIT License, without warranty of any kind. It has not had a security audit. Do not use it for data you are not allowed to send to a third-party AI provider, and do not rely on it to protect secrets or personal data.

If you deploy the web app or the API, **you** run that deployment and are responsible for it: who can reach it, how it is configured, what your host logs, and what data you send through it.

## How keys are handled by this code

| Where | What the code does |
|---|---|
| CLI | Reads `ANTHROPIC_API_KEY` from the environment (or a local `.env` file) and passes it to the Anthropic SDK. It is never written to output files or printed. |
| Web app | The key you type stays in the page's memory and is sent from your browser directly to `https://api.anthropic.com`. It is not stored (no cookies, no localStorage) and not sent to the site that serves the page. Reloading the page forgets it. |
| API (Worker) | Keys arrive in request headers (`x-anthropic-key`, `x-github-token`), are used for that one request, and are not stored. The Worker has no storage bindings, and `wrangler.toml` turns Workers observability (request logging) off. Error messages returned to callers are cut to 500 characters; the code never puts a key into them. |

What the code cannot control:

- Your Anthropic and GitHub accounts see the requests made with your keys, under their own terms.
- Your hosting provider (Cloudflare or any static host) may log metadata such as IP addresses and URLs.
- A modified or third-party deployment of this code may behave differently. Only send your keys to a deployment you control or trust.
- In the browser, anything that can run script on the page (a malicious extension, an XSS bug) could read the key. `web/public/_headers` sets a strict Content-Security-Policy on hosts that honor it.

Good practice: use a separate Anthropic API key for this tool, set a spend limit on it in the Anthropic console, and use a fine-grained GitHub token limited to the one repository the API writes to.

## Data

Transcripts are sent to Anthropic for extraction. The samples in this repository are fictional and staged. Do not commit real customer recordings or transcripts; `.gitignore` excludes `out/`, `.env` and common audio formats.

## Reporting a vulnerability

Please report security problems privately, not in a public issue:

1. Go to this repository on GitHub, **Security** tab, **Report a vulnerability** (GitHub private vulnerability reporting / security advisories).
2. Describe the problem, how to reproduce it, and the impact you expect.

Maintainers will acknowledge the report when they can and coordinate a fix and disclosure with you through the advisory. As a volunteer project there is no guaranteed response time.

## Supported versions

Only the latest release on the default branch gets fixes.
