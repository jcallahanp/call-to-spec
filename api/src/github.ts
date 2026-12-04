// GitHub helpers: open a PR that adds files on a new branch (git data API, no clone).
import { CallsError } from "./calls.js";

const NAME = /^[A-Za-z0-9_.-]+$/;

export function validRepo(repo: unknown): string {
  if (typeof repo !== "string") throw new CallsError(400, "repo must be owner/name");
  const parts = repo.split("/");
  if (parts.length !== 2 || parts.some((p) => !NAME.test(p) || p === "." || p === "..")) throw new CallsError(400, "repo must be owner/name");
  return repo;
}

/** A branch name: segments of letters, digits, _ . -, separated by "/", no "." or ".." segments, no "..". */
export function validBranch(name: unknown, what: string): string {
  if (typeof name !== "string" || name.length > 200 || name.includes("..") || name.endsWith(".lock") ||
      name.split("/").some((p) => !NAME.test(p) || p === "." || p.startsWith("."))) throw new CallsError(400, `${what} is not a valid branch name`);
  return name;
}

export function ghClient(repo: string, token: string) {
  validRepo(repo);
  return async (path: string, init: RequestInit = {}) => {
    const r = await fetch(`https://api.github.com/repos/${repo}${path}`, {
      ...init, headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "call-to-spec", "content-type": "application/json" } });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new CallsError(r.status === 401 ? 401 : 400, `GitHub ${r.status}: ${j.message ?? ""}`), { gh: r.status });
    return j;
  };
}

export async function githubPr(b: any, token: string, author?: { name: string; email: string }) {
  // Opens a PR that adds files on a new branch. b: {repo:"owner/name", base?, branch, title, body?, files:{path:content}}
  const { repo, branch, title, files } = b ?? {};
  validRepo(repo); validBranch(branch, "branch");
  if (b.base !== undefined) validBranch(b.base, "base");
  if (typeof title !== "string" || !title.trim() || !files || typeof files !== "object" || !Object.keys(files).length) throw new CallsError(400, "need repo, branch, title, files");
  for (const p of Object.keys(files))
    if (p.startsWith("/") || p.split("/").some((s) => !s || s === "." || s === "..")) throw new CallsError(400, `bad file path: ${p}`);
  const gh = ghClient(repo, token);
  const base = b.base ?? (await gh("")).default_branch;
  const baseSha = (await gh(`/git/ref/heads/${base}`)).object.sha;
  const baseTree = (await gh(`/git/commits/${baseSha}`)).tree.sha;
  const tree = await gh("/git/trees", { method: "POST", body: JSON.stringify({ base_tree: baseTree,
    tree: Object.entries(files).map(([path, content]) => ({ path, mode: "100644", type: "blob", content: String(content) })) }) });
  const commit = await gh("/git/commits", { method: "POST", body: JSON.stringify({ message: title, tree: tree.sha, parents: [baseSha], ...(author ? { author } : {}) }) });
  await gh("/git/refs", { method: "POST", body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: commit.sha }) });
  const pr = await gh("/pulls", { method: "POST", body: JSON.stringify({ title, head: branch, base, body: typeof b.body === "string" ? b.body : "" }) });
  return { url: pr.html_url, number: pr.number };
}

