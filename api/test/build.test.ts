// Build kick-off, offline: GitHub, the orchestrator and the paraphrase model are faked; storage is in memory.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../src/worker.ts";
import { BUILD_AUTHOR, Deidentifier, buildInstructions, customerId, utterances } from "../src/build.ts";
import { callsLink, reviewLink, type Env } from "../src/calls.ts";
import { memoryStore, type KVLike } from "../src/store.ts";

const root = new URL("../../", import.meta.url);
const rec = JSON.parse(readFileSync(new URL("fixtures/good-record.json", root), "utf8"));
const t1 = readFileSync(new URL("samples/staged-call-01.txt", root), "utf8");
const BASE = "https://calls.example", CALL = "CA" + "2".repeat(32), RID = "11111111-2222-4333-8444-555555555555";
const NAMES = ["Dana", "Ruiz", "Sam", "Okafor", "Alex", "Rivera", "Larkspur"];
const who = [{ text: "Dana Ruiz", as: "the customer" }, { text: "Sam Okafor", as: "the customer" }, { text: "Alex Rivera", as: "the vendor" },
  { text: "Larkspur Home Goods", as: "the customer" }];

function kv(): KVLike & { mem: ReturnType<typeof memoryStore> } {
  const mem = memoryStore();
  return { mem,
    get: ((k: string, type: string) => (type === "arrayBuffer" ? mem.bytes(k) : mem.text(k))) as KVLike["get"],
    put: async (k, v) => mem.put(k, v),
    list: async ({ prefix }) => ({ keys: (await mem.list(prefix)).map((name) => ({ name })), list_complete: true }) };
}
async function seeded(over: Partial<Env> = {}) {
  const store = kv();
  await store.mem.put(`transcripts/${CALL}.txt`, t1);
  await store.mem.put(`reviews/${RID}.json`, JSON.stringify({ id: RID, customer: "larkspur", customer_name: "Dana Ruiz", call_sids: [CALL],
    created_at: "2026-12-04T10:00:00.000Z", passed: true, failures: [], record: rec, spec_md: "", questions_md: "", approved_at: null }));
  const env: Env = { STORE_KV: store, REVIEW_SECRET: "review-secret", PUBLIC_URL: BASE, OWNER_NAME: "Alex Rivera",
    BUILDS_REPO: "acme/builds", BUILDS_GITHUB_TOKEN: "gh-test", ...over };
  return { env, store };
}
const review = async (env: Env) => JSON.parse((await (env.STORE_KV as any).mem.text(`reviews/${RID}.json`))!);

// Fake GitHub (git data API) + orchestrator.
const gh: { url: string; method: string; body: any; auth: string | null }[] = [];
let refTaken = 0; const realFetch = globalThis.fetch;
before(() => {
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const url = String(input), method = init.method ?? "GET";
    const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    gh.push({ url, method, body, auth: new Headers(init.headers).get("authorization") });
    if (url.startsWith("https://boomi.example/")) return new Response("ok");
    const p = url.replace("https://api.github.com/repos/acme/builds", "");
    if (p === "" ) return Response.json({ default_branch: "main" });
    if (p === "/git/ref/heads/main") return Response.json({ object: { sha: "base" } });
    if (p === "/git/commits/base") return Response.json({ tree: { sha: "tree0" } });
    if (p === "/git/trees") return Response.json({ sha: "tree1" });
    if (p === "/git/commits") return Response.json({ sha: "c1" });
    if (p === "/git/refs") return refTaken-- > 0 ? Response.json({ message: "Reference already exists" }, { status: 422 }) : Response.json({}, { status: 201 });
    if (p === "/pulls") return Response.json({ html_url: "https://github.com/acme/builds/pull/7", number: 7 }, { status: 201 });
    return new Response("unexpected " + url, { status: 500 });
  }) as typeof fetch;
});
after(() => { globalThis.fetch = realFetch; });
const ctxOf = () => { const waits: Promise<unknown>[] = []; return { waits, ctx: { waitUntil: (p: Promise<unknown>) => { waits.push(p); } } }; };

function clean(md: string) {
  for (const n of NAMES) assert.ok(!new RegExp(`\\b${n}\\b`, "i").test(md), `name ${n} leaked`);
  assert.ok(!/\b\d\d:\d\d:\d\d\b/.test(md), "timestamp leaked");
  assert.ok(!/555/.test(md), "phone leaked");
  for (const u of utterances(t1)) assert.ok(!md.toLowerCase().includes(u.toLowerCase()), `transcript line leaked: ${u}`);
  assert.deepEqual(new Deidentifier(who, [t1]).problems(md), []);
}

test("Deidentifier: names, phone numbers and transcript times out; transcript runs found and masked", () => {
  const d = new Deidentifier(who, [t1]);
  assert.equal(d.redact("Dana Ruiz and Sam asked Alex; call +1 (919) 555-0123 or 555-0199 at 00:01:10 on 2026-12-04."),
    "the customer and the customer asked the vendor; call [number removed] or [number removed] at [time] on 2026-12-04.");
  assert.equal(d.redact("Larkspur's stores. Will the sales team"), "the customer's stores. Will the sales team");
  const s = "As said: our online orders land in Shopify, but inventory lives elsewhere.";
  assert.equal(d.overlaps(s).length, 1);
  assert.equal(d.mask(s), "As said: […] elsewhere.");
  assert.deepEqual(d.problems("The system shall sync stock within five minutes."), []);
});

test("buildInstructions: structured fields only, no names/quotes/times; overlapping fields paraphrased, the rest masked", async () => {
  const sent: Record<string, string>[] = [];
  const ins = await buildInstructions({ record: rec, transcripts: [t1], who, customerId: "cust-0123456789", approvedAt: "2026-12-04T10:00:00Z",
    paraphrase: async (f) => { sent.push(f); return Object.fromEntries(Object.keys(f).map((k, i) => [k, i === 0 ? `Reworded by Dana Ruiz ${i}.` : f[k]])); } });
  const md = ins.markdown;
  clean(md);
  assert.match(md, /^# Build instructions: cust-0123456789/);
  for (const r of rec.requirements) assert.ok(md.includes(`### ${r.id} (${r.priority}`), r.id);
  assert.match(md, /Acceptance criteria:\n- /);
  assert.match(md, /## Unresolved \(open questions\)/);
  for (const q of rec.open_questions) assert.ok(md.includes(`- ${q.id} (`), q.id);
  assert.ok(!md.includes(rec.requirements[0].source.quote));
  assert.equal(sent.length, 1);  // one model call for all overlapping fields
  assert.ok(ins.paraphrased >= 1);
  assert.match(md, /Reworded by the customer 0\./);  // paraphrase output is redacted again
  // No paraphraser: still clean (masked).
  const plain = await buildInstructions({ record: rec, transcripts: [t1], who, customerId: "cust-0123456789", approvedAt: "2026-12-04T10:00:00Z" });
  clean(plain.markdown);
  assert.equal(await customerId("k", "larkspur"), await customerId("k", "larkspur"));
  assert.match(await customerId("k", "larkspur"), /^cust-[0-9a-f]{10}$/);
  assert.notEqual(await customerId("k", "larkspur"), await customerId("other", "larkspur"));
});

test("approve -> orchestrator event; owner POST /v1/github/pr {review_id} opens the build PR once; /calls shows the link", async () => {
  const { env } = await seeded({ APPROVAL_WEBHOOK_URL: "https://boomi.example/ws/simple/executeCtsApproval", RECORDING_WEBHOOK_AUTH: "Basic abc" });
  const link = await reviewLink(new Request(BASE), env, RID);
  const owner = (b: unknown, auth = "Bearer review-secret") => worker.fetch(new Request(BASE + "/v1/github/pr", { method: "POST",
    headers: { "content-type": "application/json", authorization: auth }, body: JSON.stringify(b) }), env, ctxOf().ctx);

  assert.equal((await owner({ review_id: RID })).status, 409);  // not approved yet
  assert.equal((await owner({ review_id: RID }, "Bearer nope")).status, 401);
  gh.length = 0;
  const { waits, ctx } = ctxOf();
  const r = await worker.fetch(new Request(link, { method: "POST" }), env, ctx);
  assert.equal(r.status, 303);
  await Promise.all(waits);
  const ev = gh.find((x) => x.url.startsWith("https://boomi.example/"))!;
  assert.deepEqual(ev.body, { event: "approved", review_id: RID });
  assert.equal(ev.auth, "Basic abc");
  assert.equal(gh.filter((x) => x.url.includes("api.github.com")).length, 0);  // the orchestrator opens the PR, not the Worker
  // Approving again does not send a second event.
  const again = ctxOf(); await worker.fetch(new Request(link, { method: "POST" }), env, again.ctx); assert.equal(again.waits.length, 0);

  gh.length = 0; refTaken = 1;  // that day's branch already exists -> "-2"
  const res = await owner({ review_id: RID });
  assert.equal(res.status, 200);
  const out: any = await res.json();
  const cust = await customerId("review-secret", "larkspur");
  assert.equal(out.url, "https://github.com/acme/builds/pull/7");
  assert.equal(out.branch, `build/${cust}-${(await review(env)).approved_at.slice(0, 10)}-2`);
  assert.equal(out.existing, false);
  const tree = gh.find((x) => x.url.endsWith("/git/trees"))!.body.tree;
  assert.deepEqual(tree.map((t: any) => t.path), [`builds/${cust}/BUILD-INSTRUCTIONS.md`]);
  clean(tree[0].content);
  assert.deepEqual(gh.find((x) => x.url.endsWith("/git/commits") && x.method === "POST")!.body.author, BUILD_AUTHOR);
  const pr = gh.find((x) => x.url.endsWith("/pulls"))!.body;
  assert.equal(pr.head, out.branch); clean(pr.title + pr.body);
  assert.ok(gh.every((x) => !x.url.includes("api.github.com") || x.auth === "Bearer gh-test"));

  gh.length = 0;
  const second: any = await (await owner({ review_id: RID })).json();
  assert.equal(second.existing, true); assert.equal(second.url, out.url);
  assert.equal(gh.length, 0);

  const index = await (await worker.fetch(new Request(await callsLink(new Request(BASE), env)), env, ctxOf().ctx)).text();
  assert.match(index, /href="https:\/\/github.com\/acme\/builds\/pull\/7">PR #7/);
  const page = await (await worker.fetch(new Request(link), env, ctxOf().ctx)).text();
  assert.match(page, /pull request #7/);
});

test("without an orchestrator, Approve opens the PR itself; failures are recorded on the review", async () => {
  const { env } = await seeded();
  gh.length = 0; refTaken = 0;
  const { waits, ctx } = ctxOf();
  await worker.fetch(new Request(await reviewLink(new Request(BASE), env, RID), { method: "POST" }), env, ctx);
  await Promise.all(waits);
  assert.equal((await review(env)).build.number, 7);

  const bad = await seeded({ BUILDS_REPO: "acme/missing" });
  const w2 = ctxOf();
  await worker.fetch(new Request(await reviewLink(new Request(BASE), bad.env, RID), { method: "POST" }), bad.env, w2.ctx);
  await Promise.all(w2.waits);
  const rv = await review(bad.env);
  assert.ok(!rv.build); assert.match(rv.build_error, /GitHub 500|unexpected/);
});

test("BYOK /v1/github/pr is unchanged: needs x-github-token", async () => {
  const r = await worker.fetch(new Request(BASE + "/v1/github/pr", { method: "POST", body: "{}" }), {}, ctxOf().ctx);
  assert.equal(r.status, 401);
});
