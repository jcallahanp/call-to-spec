// call-to-spec engine API. The /v1/run, /v1/check, /v1/render, /v1/github/pr routes are stateless BYOK: callers send their own
// keys per request; nothing is stored or logged. The optional call-recording routes (calls.ts) use the deployer's own
// secrets and private storage; they answer 501 until configured.
// No security guarantees (see SECURITY.md).
import { SCHEMA, VERSION, check, questionsMd, run, specMd } from "call-to-spec";
import * as calls from "./calls.js";
import type { Ctx, Env } from "./calls.js";

const MAX_BODY_BYTES = 1_300_000; // 6 calls x 200,000 characters plus a record, with headroom
const NAME = /^[A-Za-z0-9_.-]+$/;

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body, null, 1), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const bad = (msg: string, status = 400) => json({ error: msg }, status);

async function body(req: Request): Promise<any> {
  const len = Number(req.headers.get("content-length") ?? "0");
  if (len > MAX_BODY_BYTES) throw new HttpError(413, `body too large: at most ${MAX_BODY_BYTES} bytes`);
  const text = await req.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) throw new HttpError(413, `body too large: at most ${MAX_BODY_BYTES} bytes`);
  try { return JSON.parse(text); } catch { throw new HttpError(400, "body must be JSON"); }
}

function transcriptsMap(arr: unknown): Record<number, string> {
  if (!Array.isArray(arr) || !arr.length || arr.some((t) => typeof t !== "string" || !t.trim())) throw new HttpError(400, "calls must be a non-empty array of transcript strings, oldest first");
  if (arr.length > 6) throw new HttpError(400, "at most 6 calls per request");
  if (arr.some((t: string) => t.length > 200_000)) throw new HttpError(400, "each transcript must be under 200,000 characters");
  return Object.fromEntries(arr.map((t: string, i: number) => [i + 1, t]));
}

/** Schema-only validation of a caller's record (no transcripts needed). Returns schema failures. */
function schemaFailures(record: unknown): string[] {
  if (!record || typeof record !== "object") return ["schema: record must be an object"];
  return check(record as any, {}).filter((f) => f.startsWith("schema:"));
}

// ---------- GitHub ----------
function validRepo(repo: unknown): string {
  if (typeof repo !== "string") throw new HttpError(400, "repo must be owner/name");
  const parts = repo.split("/");
  if (parts.length !== 2 || parts.some((p) => !NAME.test(p) || p === "." || p === "..")) throw new HttpError(400, "repo must be owner/name");
  return repo;
}

/** A branch name: segments of letters, digits, _ . -, separated by "/", no "." or ".." segments, no "..". */
function validBranch(name: unknown, what: string): string {
  if (typeof name !== "string" || name.length > 200 || name.includes("..") || name.endsWith(".lock") ||
      name.split("/").some((p) => !NAME.test(p) || p === "." || p.startsWith("."))) throw new HttpError(400, `${what} is not a valid branch name`);
  return name;
}

function ghClient(repo: string, token: string) {
  validRepo(repo);
  return async (path: string, init: RequestInit = {}) => {
    const r = await fetch(`https://api.github.com/repos/${repo}${path}`, {
      ...init, headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "call-to-spec", "content-type": "application/json" } });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new HttpError(r.status === 401 ? 401 : 400, `GitHub ${r.status}: ${j.message ?? ""}`), { gh: r.status });
    return j;
  };
}

async function githubPr(b: any, token: string) {
  // Opens a PR that adds files on a new branch. b: {repo:"owner/name", base?, branch, title, body?, files:{path:content}}
  const { repo, branch, title, files } = b ?? {};
  validRepo(repo); validBranch(branch, "branch");
  if (b.base !== undefined) validBranch(b.base, "base");
  if (typeof title !== "string" || !title.trim() || !files || typeof files !== "object" || !Object.keys(files).length) throw new HttpError(400, "need repo, branch, title, files");
  for (const p of Object.keys(files))
    if (p.startsWith("/") || p.split("/").some((s) => !s || s === "." || s === "..")) throw new HttpError(400, `bad file path: ${p}`);
  const gh = ghClient(repo, token);
  const base = b.base ?? (await gh("")).default_branch;
  const baseSha = (await gh(`/git/ref/heads/${base}`)).object.sha;
  const baseTree = (await gh(`/git/commits/${baseSha}`)).tree.sha;
  const tree = await gh("/git/trees", { method: "POST", body: JSON.stringify({ base_tree: baseTree,
    tree: Object.entries(files).map(([path, content]) => ({ path, mode: "100644", type: "blob", content: String(content) })) }) });
  const commit = await gh("/git/commits", { method: "POST", body: JSON.stringify({ message: title, tree: tree.sha, parents: [baseSha] }) });
  await gh("/git/refs", { method: "POST", body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: commit.sha }) });
  const pr = await gh("/pulls", { method: "POST", body: JSON.stringify({ title, head: branch, base, body: typeof b.body === "string" ? b.body : "" }) });
  return { url: pr.html_url, number: pr.number };
}

// ---------- routes ----------
function header(req: Request, name: string, hint: string): string {
  const v = req.headers.get(name);
  if (!v) throw new HttpError(401, `send ${hint} in the ${name} header`);
  return v;
}

async function route(req: Request, url: URL, env: Env, ctx: Ctx): Promise<Response> {
  if (req.method === "GET" && url.pathname === "/") return json({ name: "call-to-spec API", version: VERSION,
    docs: "POST /v1/run, /v1/check, /v1/render, /v1/github/pr; GET /v1/schema. Optional call recording: POST /v1/calls/dial, /v1/calls/ingest, /v1/calls/notify, /v1/calls/alert, /v1/contacts; Twilio webhooks /twilio/*, GET /calls (signed index), GET /review/:id",
    byok: true, security: "none guaranteed" });
  if (req.method === "GET" && url.pathname === "/v1/schema") return json(SCHEMA);
  if ((req.method === "GET" || req.method === "POST") && url.pathname === "/calls") return calls.callsIndex(req, env);
  const rid = url.pathname.match(/^\/review\/([0-9a-f-]{36})$/);
  if (rid && (req.method === "GET" || req.method === "POST")) return calls.reviewPage(req, env, rid[1]);
  if (req.method !== "POST") return bad("not found", 404);

  switch (url.pathname) {
    case "/v1/run": {
      const key = header(req, "x-anthropic-key", "your Anthropic key");
      const b = await body(req); const ts = transcriptsMap(b.calls);
      if (b.model !== undefined && (typeof b.model !== "string" || !/^[\w.:@-]{1,100}$/.test(b.model))) throw new HttpError(400, "model must be a model id string");
      const res = await run(Object.values(ts), { apiKey: key, model: b.model });
      const ok = res.record && !res.failures.some((f) => f.startsWith("schema:"));
      return json({ passed: res.passed, failures: res.failures, attempts: res.log, record: res.record,
        spec_md: ok ? specMd(res.record!) : null, questions_md: ok ? questionsMd(res.record!) : null });
    }
    case "/v1/check": {
      const b = await body(req);
      const ts = transcriptsMap(b.calls);
      const schema = schemaFailures(b.record);
      return json({ failures: schema.length ? schema : check(b.record, ts) });
    }
    case "/v1/render": {
      const b = await body(req);
      const schema = schemaFailures(b.record);
      if (schema.length) return json({ error: "record does not match the schema", failures: schema }, 400);
      return json({ spec_md: specMd(b.record), questions_md: questionsMd(b.record) });
    }
    case "/v1/github/pr": {
      const token = header(req, "x-github-token", "a GitHub token");
      return json(await githubPr(await body(req), token));
    }
    // Call recording (optional; owner/orchestrator endpoints need Authorization: Bearer <REVIEW_SECRET>)
    case "/v1/calls/dial": calls.requireOwner(req, env); return json(await calls.dial(req, env, await body(req)));
    case "/v1/calls/ingest": calls.requireOwner(req, env); return json(await calls.ingest(req, env, await body(req)));
    case "/v1/calls/notify": calls.requireOwner(req, env); return json(await calls.notify(req, env, await body(req)));
    case "/v1/calls/alert": calls.requireOwner(req, env); return json(await calls.alert(env, await body(req)));
    case "/v1/contacts": calls.requireOwner(req, env); return json(await calls.addContact(env, await body(req)));
    // Twilio webhooks (X-Twilio-Signature checked)
    case "/twilio/bridge": return calls.bridge(req, env);
    case "/twilio/voice": return calls.inbound(req, env);
    case "/twilio/owner-dial": return calls.ownerDial(req, env);
    case "/twilio/recording": return calls.recordingReady(req, env, ctx);
  }
  return bad("not found", 404);
}

export default {
  async fetch(req: Request, env: Env = {}, ctx: Ctx = { waitUntil() {} }): Promise<Response> {
    try {
      return await route(req, new URL(req.url), env, ctx);
    } catch (e: any) {
      // HttpError: its status. Anthropic SDK errors carry .status: 401 stays 401, others become 502.
      const status = e instanceof HttpError || e instanceof calls.CallsError ? e.status : e?.status >= 400 && e.status < 600 ? (e.status === 401 ? 401 : 502) : 400;
      return bad(String(e?.message ?? e).slice(0, 500), status);
    }
  },
};
