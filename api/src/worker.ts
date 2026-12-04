// call-to-spec engine API. Stateless BYOK: callers send their own keys per request; nothing is stored or logged.
// No security guarantees (see SECURITY.md).
import { run } from "../../engine/src/pipeline.js";
import { check } from "../../engine/src/checks.js";
import { questionsMd, specMd } from "../../engine/src/render.js";
import { SCHEMA } from "../../engine/src/generated.js";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body, null, 1), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const bad = (msg: string, status = 400) => json({ error: msg }, status);

async function body(req: Request): Promise<any> {
  try { return await req.json(); } catch { throw new Error("body must be JSON"); }
}

function transcriptsMap(arr: unknown): Record<number, string> {
  if (!Array.isArray(arr) || !arr.length || arr.some((t) => typeof t !== "string" || !t.trim())) throw new Error("calls must be a non-empty array of transcript strings, oldest first");
  if (arr.length > 6) throw new Error("at most 6 calls per request");
  if (arr.some((t: string) => t.length > 200_000)) throw new Error("each transcript must be under 200,000 characters");
  return Object.fromEntries(arr.map((t: string, i: number) => [i + 1, t]));
}

async function githubPr(b: any, token: string) {
  // Opens a PR that adds files under a new branch. b: {repo:"owner/name", base?:"main", branch, title, body?, files:{path:content}}
  const { repo, branch, title, files } = b ?? {};
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? "") || !/^[\w./-]+$/.test(branch ?? "") || !title || !files || typeof files !== "object") throw new Error("need repo, branch, title, files");
  const gh = (path: string, init: RequestInit = {}) => fetch(`https://api.github.com/repos/${repo}${path}`, {
    ...init, headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "call-to-spec", "content-type": "application/json" } })
    .then(async (r) => { const j: any = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`GitHub ${r.status}: ${j.message ?? ""}`); return j; });
  const base = b.base ?? (await gh("")).default_branch;
  const baseSha = (await gh(`/git/ref/heads/${base}`)).object.sha;
  const baseTree = (await gh(`/git/commits/${baseSha}`)).tree.sha;
  const tree = await gh("/git/trees", { method: "POST", body: JSON.stringify({ base_tree: baseTree,
    tree: Object.entries(files).map(([path, content]) => ({ path, mode: "100644", type: "blob", content: String(content) })) }) });
  const commit = await gh("/git/commits", { method: "POST", body: JSON.stringify({ message: title, tree: tree.sha, parents: [baseSha] }) });
  await gh("/git/refs", { method: "POST", body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: commit.sha }) });
  const pr = await gh("/pulls", { method: "POST", body: JSON.stringify({ title, head: branch, base, body: b.body ?? "" }) });
  return { url: pr.html_url, number: pr.number };
}

// Inbox convention: inbox/<customer>/call-<n>.txt (one folder per customer, calls numbered oldest first).
// Processed calls are moved to processed/<customer>/. A customer is "pending" when its inbox folder has files.
function ghClient(repo: string, token: string) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? "")) throw new Error("repo must be owner/name");
  return (path: string, init: RequestInit = {}) => fetch(`https://api.github.com/repos/${repo}${path}`, {
    ...init, headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "call-to-spec", "content-type": "application/json" } })
    .then(async (r) => { const j: any = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(`GitHub ${r.status}: ${j.message ?? ""}`), { gh: r.status }); return j; });
}
const b64d = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\n/g, "")), (c) => c.charCodeAt(0)));
const callNo = (name: string) => Number((name.match(/call-(\d+)/) ?? [])[1] ?? 0);

async function listDir(gh: any, path: string): Promise<any[]> {
  try { return await gh(`/contents/${path}`); } catch (e: any) { if (e.gh === 404) return []; throw e; }
}

async function inbox(repo: string, token: string) {
  // Returns one item per customer with new calls: all calls (processed + new, oldest first) so the spec is a merge.
  const gh = ghClient(repo, token);
  const customers = (await listDir(gh, "inbox")).filter((x: any) => x.type === "dir");
  const items = [];
  for (const c of customers) {
    const fresh = (await listDir(gh, `inbox/${c.name}`)).filter((f: any) => f.type === "file" && /call-\d+\.txt$/.test(f.name));
    if (!fresh.length) continue;
    const done = (await listDir(gh, `processed/${c.name}`)).filter((f: any) => f.type === "file" && /call-\d+\.txt$/.test(f.name));
    const all = [...done.map((f: any) => ({ ...f, dir: "processed" })), ...fresh.map((f: any) => ({ ...f, dir: "inbox" }))]
      .sort((a, b) => callNo(a.name) - callNo(b.name));
    const calls = [];
    for (const f of all) calls.push(b64d((await gh(`/contents/${f.path}`)).content));
    items.push({ customer: c.name, call_files: all.map((f) => f.path), new_files: fresh.map((f: any) => f.path), calls });
  }
  return { items };
}

async function archive(repo: string, token: string, files: string[]) {
  // Moves inbox/<customer>/<file> to processed/<customer>/<file> in one commit on the default branch.
  if (!Array.isArray(files) || !files.length || files.some((f) => !/^inbox\/[\w.-]+\/call-\d+\.txt$/.test(f))) throw new Error("files must be inbox/<customer>/call-<n>.txt paths");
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

export default {
  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    try {
      if (req.method === "GET" && url.pathname === "/") return json({ name: "call-to-spec API", docs: "POST /v1/run, /v1/check, /v1/render, /v1/github/inbox, /v1/github/pr, /v1/github/archive; GET /v1/schema", byok: true, security: "none guaranteed" });
      if (req.method === "GET" && url.pathname === "/v1/schema") return json(SCHEMA);
      if (req.method !== "POST") return bad("not found", 404);

      if (url.pathname === "/v1/run") {
        const key = req.headers.get("x-anthropic-key");
        if (!key) return bad("send your Anthropic key in the x-anthropic-key header", 401);
        const b = await body(req); const ts = transcriptsMap(b.calls);
        const res = await run(Object.values(ts), { apiKey: key, model: b.model });
        const ok = res.record && !res.failures.some((f) => f.startsWith("schema:"));
        return json({ passed: res.passed, failures: res.failures, attempts: res.log, record: res.record,
          spec_md: ok ? specMd(res.record!) : null, questions_md: ok ? questionsMd(res.record!) : null });
      }
      if (url.pathname === "/v1/check") {
        const b = await body(req);
        return json({ failures: check(b.record, transcriptsMap(b.calls)) });
      }
      if (url.pathname === "/v1/render") {
        const b = await body(req);
        return json({ spec_md: specMd(b.record), questions_md: questionsMd(b.record) });
      }
      if (url.pathname === "/v1/github/inbox" || url.pathname === "/v1/github/archive") {
        const token = req.headers.get("x-github-token");
        if (!token) return bad("send a GitHub token in the x-github-token header", 401);
        const b = await body(req);
        return json(url.pathname.endsWith("inbox") ? await inbox(b.repo, token) : await archive(b.repo, token, b.files));
      }
      if (url.pathname === "/v1/github/pr") {
        const token = req.headers.get("x-github-token");
        if (!token) return bad("send a GitHub token in the x-github-token header", 401);
        return json(await githubPr(await body(req), token));
      }
      return bad("not found", 404);
    } catch (e: any) {
      const status = e?.status && e.status >= 400 && e.status < 600 ? (e.status === 401 ? 401 : 502) : 400;
      return bad(String(e?.message ?? e).slice(0, 500), status);
    }
  },
};
