// call-to-spec engine API. Stateless BYOK: callers send their own keys per request; nothing is stored or logged.
// No security guarantees (see SECURITY.md).
import { SCHEMA, VERSION, check, questionsMd, run, specMd } from "call-to-spec";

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
type Gh = ReturnType<typeof ghClient>;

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

// Inbox convention: inbox/<customer>/call-<n>.txt (one folder per customer, calls numbered oldest first).
// Processed calls are moved to processed/<customer>/. A customer is "pending" when its inbox folder has files.
const b64d = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\n/g, "")), (c) => c.charCodeAt(0)));
const callNo = (name: string) => Number((name.match(/call-(\d+)/) ?? [])[1] ?? 0);

async function listDir(gh: Gh, path: string): Promise<any[]> {
  try { return await gh(`/contents/${path}`); } catch (e: any) { if (e.gh === 404) return []; throw e; }
}

async function inbox(repo: string, token: string) {
  // Returns one item per customer with new calls: all calls (processed + new, oldest first) so the spec is a merge.
  const gh = ghClient(repo, token);
  const customers = (await listDir(gh, "inbox")).filter((x: any) => x.type === "dir" && NAME.test(x.name));
  const items = [];
  for (const c of customers) {
    const fresh = (await listDir(gh, `inbox/${c.name}`)).filter((f: any) => f.type === "file" && /^call-\d+\.txt$/.test(f.name));
    if (!fresh.length) continue;
    const done = (await listDir(gh, `processed/${c.name}`)).filter((f: any) => f.type === "file" && /^call-\d+\.txt$/.test(f.name));
    const all = [...done, ...fresh].sort((a, b) => callNo(a.name) - callNo(b.name));
    const calls = [];
    for (const f of all) calls.push(b64d((await gh(`/contents/${f.path}`)).content));
    items.push({ customer: c.name, call_files: all.map((f) => f.path), new_files: fresh.map((f: any) => f.path), calls });
  }
  return { items };
}

async function archive(repo: string, token: string, files: string[]) {
  // Moves inbox/<customer>/<file> to processed/<customer>/<file> in one commit on the default branch.
  if (!Array.isArray(files) || !files.length || files.some((f) => typeof f !== "string" || !/^inbox\/[\w-][\w.-]*\/call-\d+\.txt$/.test(f)))
    throw new HttpError(400, "files must be inbox/<customer>/call-<n>.txt paths");
  const gh = ghClient(repo, token);
  const base = (await gh("")).default_branch;
  const headSha = (await gh(`/git/ref/heads/${base}`)).object.sha;
  const baseTree = (await gh(`/git/commits/${headSha}`)).tree.sha;
  const tree: any[] = [];
  for (const f of files) {
    const meta = await gh(`/contents/${f}`);
    tree.push({ path: f.replace(/^inbox\//, "processed/"), mode: "100644", type: "blob", sha: meta.sha });
    tree.push({ path: f, mode: "100644", type: "blob", sha: null });
  }
  const t = await gh("/git/trees", { method: "POST", body: JSON.stringify({ base_tree: baseTree, tree }) });
  const commit = await gh("/git/commits", { method: "POST", body: JSON.stringify({ message: `call-to-spec: processed ${files.length} call file(s)`, tree: t.sha, parents: [headSha] }) });
  await gh(`/git/refs/heads/${base}`, { method: "PATCH", body: JSON.stringify({ sha: commit.sha }) });
  return { moved: files.length, commit: commit.sha };
}

// ---------- routes ----------
function header(req: Request, name: string, hint: string): string {
  const v = req.headers.get(name);
  if (!v) throw new HttpError(401, `send ${hint} in the ${name} header`);
  return v;
}

async function route(req: Request, url: URL): Promise<Response> {
  if (req.method === "GET" && url.pathname === "/") return json({ name: "call-to-spec API", version: VERSION,
    docs: "POST /v1/run, /v1/check, /v1/render, /v1/github/inbox, /v1/github/pr, /v1/github/archive; GET /v1/schema", byok: true, security: "none guaranteed" });
  if (req.method === "GET" && url.pathname === "/v1/schema") return json(SCHEMA);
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
    case "/v1/github/inbox": {
      const token = header(req, "x-github-token", "a GitHub token");
      return json(await inbox((await body(req)).repo, token));
    }
    case "/v1/github/archive": {
      const token = header(req, "x-github-token", "a GitHub token");
      const b = await body(req);
      return json(await archive(b.repo, token, b.files));
    }
    case "/v1/github/pr": {
      const token = header(req, "x-github-token", "a GitHub token");
      return json(await githubPr(await body(req), token));
    }
  }
  return bad("not found", 404);
}

export default {
  async fetch(req: Request): Promise<Response> {
    try {
      return await route(req, new URL(req.url));
    } catch (e: any) {
      // HttpError: its status. Anthropic SDK errors carry .status: 401 stays 401, others become 502.
      const status = e instanceof HttpError ? e.status : e?.status >= 400 && e.status < 600 ? (e.status === 401 ? 401 : 502) : 400;
      return bad(String(e?.message ?? e).slice(0, 500), status);
    }
  },
};
