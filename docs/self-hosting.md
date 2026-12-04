# Self-hosting

There is no hosted service. You run your own copy of the web app, the API, or both. Neither needs a server you maintain, a database, or any secret stored on the host: users bring their own keys.

## Web app on any static host

The web app is static files: `index.html`, `styles.css`, `app.js`, `samples/*.json` and `_headers`.

Build:

```sh
npm ci
npm run build -w call-to-spec-web
```

Output: `web/dist/`. Upload that folder to any static host. Some options:

| Host | How |
|---|---|
| Cloudflare Pages | `npx wrangler pages deploy web/dist --project-name call-to-spec` (creates the project on first run). |
| Netlify | Drag `web/dist/` into the Netlify UI, or `npx netlify deploy --dir web/dist --prod`. |
| GitHub Pages | Push the contents of `web/dist/` to a `gh-pages` branch, or use an Actions workflow that uploads `web/dist/`. |
| Any web server | Copy `web/dist/` to the document root. It needs no rewrites and no server-side code. |

Test locally first:

```sh
npm run web
```

then open http://127.0.0.1:4173.

### Required and recommended headers

Nothing special is required: the app only fetches its own `samples/*.json` and calls `https://api.anthropic.com` from the browser (the Anthropic SDK sends the `anthropic-dangerous-direct-browser-access: true` header that the API requires for browser calls).

Recommended, and already in `web/public/_headers` (honored by Cloudflare Pages and Netlify; set them yourself elsewhere):

```
Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' https://api.anthropic.com; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'
Referrer-Policy: no-referrer
X-Content-Type-Options: nosniff
Permissions-Policy: camera=(), microphone=(), geolocation=()
```

`connect-src` must include `https://api.anthropic.com`, or "Use your own call" fails. Serve over HTTPS: visitors type an API key into the page.

### Changing the samples

`web/build.mjs` lists the samples shown under "Run a sample". Each points at transcripts in `samples/` and a precomputed run in `samples/runs/<id>/` (`requirements.json` + `checks.json`). Add a run there and an entry in the `samples` array, then rebuild.

## API on Cloudflare Workers

Requirements: a Cloudflare account. The Workers Free plan is enough for `/v1/check`, `/v1/render`, `/v1/schema` and the GitHub endpoint. Call recording needs storage and its own keys: see [calls.md](calls.md). `/v1/run` streams a long model response (tens of thousands of tokens) and then parses and checks it, which can exceed the Free plan's CPU limit per request; plan on the Workers Paid plan for `/v1/run`. `/v1/run` has not been tested on the Free plan.

```sh
npm ci
npx wrangler login
npm run deploy -w call-to-spec-api
```

`npm run deploy -w call-to-spec-api` generates the engine's schema files (`npm run gen -w call-to-spec`), then runs `wrangler deploy` in `api/`, which bundles `api/src/worker.ts` together with the engine and prints the URL: `https://<your-worker>.workers.dev`, where `<your-worker>` is the Worker name (`call-to-spec-api`) followed by your account's workers.dev subdomain. If you run `npx wrangler deploy` inside `api/` yourself, run `npm run gen` at the repository root first, or the bundle fails with a missing `generated.js` import.

Check it:

```sh
curl -s https://<your-worker>.workers.dev/
```

Settings in `api/wrangler.toml`:

| Setting | Value | Why |
|---|---|---|
| `name` | `call-to-spec-api` | Worker name, part of the URL. Change it freely. |
| `compatibility_flags` | `nodejs_compat` | The Anthropic SDK uses a few Node APIs. |
| `workers_dev` | `true` | Publish on `*.workers.dev`. Set to `false` and add a `routes` entry to use your own domain instead. |
| `[observability] enabled` | `false` | Keeps request data out of Workers logs. If you turn it on, logs may contain request metadata. |

No secrets or bindings are configured: callers send keys per request (`x-anthropic-key`, `x-github-token`; see [api.md](api.md)).

### Limits to know

- `/v1/run` waits for the model: typically 1-2 minutes per call, up to about 4 minutes per call when a check fails and the call is retried. Worst case for the maximum of 6 calls is roughly 20-25 minutes. Workers do not limit wall-clock time while waiting on a fetch, but your client must keep the connection open that long (or run fewer calls per request).
- Workers limit CPU time per request. Streaming and parsing the model's response in `/v1/run` is the expensive part; if you see "exceeded CPU" errors, move to the Paid plan or raise `limits.cpu_ms` in `wrangler.toml` (Paid plan only).
- Request bodies are limited to 6 calls of under 200,000 characters each.

### Protecting your deployment

Anyone who knows the URL can call it. Without a key they can only use the free endpoints (`/v1/check`, `/v1/render`, `/v1/schema`), which still cost you Worker requests. To restrict access, put it behind Cloudflare Access, or add a shared-secret header check in `worker.ts`.

### Run the API locally

```sh
npm run dev -w call-to-spec-api
```

Serves on http://127.0.0.1:8787 using the local Workers runtime (workerd).

If npm blocked install scripts during `npm ci` (npm 11 can do this and prints a warning naming `workerd`), local `wrangler dev` may need them: run `npm install-scripts approve workerd` or reinstall with scripts allowed. `wrangler deploy` does not need workerd.

## Running the CLI on a server or in CI

The CLI needs only Node.js and `ANTHROPIC_API_KEY`. In GitHub Actions, store the key as a repository secret and pass it as an environment variable; never echo it. The exit code (0 pass, 2 needs review) can gate a workflow.
