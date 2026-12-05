// Call-recording routes, offline: Twilio, Deepgram and the model are faked; storage is in memory.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../src/worker.ts";
import { callsLink, dialTarget, formatTranscript, twilioSignature, workerModels, type Env } from "../src/calls.ts";
import { memoryStore, type KVLike } from "../src/store.ts";
import { startFakeAnthropic, type FakeAnthropic } from "../../engine/test/fake-anthropic.ts";
import { startFakeOpenAI, type FakeOpenAI } from "../../engine/test/fake-openai.ts";

const root = new URL("../../", import.meta.url);
const rec = JSON.parse(readFileSync(new URL("fixtures/good-record.json", root), "utf8"));
const t1 = readFileSync(new URL("samples/staged-call-01.txt", root), "utf8");

const SID = "AC" + "1".repeat(32), TOKEN = "twilio-test-token", CALL = "CA" + "2".repeat(32), REC = "RE" + "3".repeat(32);
const OWNER = "+19195550101", CUSTOMER = "+19195550102", NUMBER = "+19195550103";  // fictional 555-01xx numbers
const BASE = "https://calls.example";

// Memory store exposed through the KV interface the Worker binds.
function kv(): KVLike & { mem: ReturnType<typeof memoryStore> } {
  const mem = memoryStore();
  return { mem,
    get: ((k: string, type: string) => (type === "arrayBuffer" ? mem.bytes(k) : mem.text(k))) as KVLike["get"],
    put: async (k, v) => mem.put(k, v),
    list: async ({ prefix }) => ({ keys: (await mem.list(prefix)).map((name) => ({ name })), list_complete: true }) };
}
const envWith = (over: Partial<Env> = {}): Env => ({ STORE_KV: kv(), TWILIO_ACCOUNT_SID: SID, TWILIO_AUTH_TOKEN: TOKEN, TWILIO_NUMBER: NUMBER,
  OWNER_PHONE: OWNER, OWNER_NAME: "Alex Rivera", DEEPGRAM_API_KEY: "dg-test", ANTHROPIC_API_KEY: "ak-test", REVIEW_SECRET: "review-secret",
  PUBLIC_URL: BASE, ...over });

const waits: Promise<unknown>[] = [];
const ctx = { waitUntil: (p: Promise<unknown>) => { waits.push(p); } };
const call = (env: Env, path: string, init: RequestInit = {}) => worker.fetch(new Request(BASE + path, init), env, ctx);
const owner = (env: Env, path: string, body: unknown) =>
  call(env, path, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer review-secret" }, body: JSON.stringify(body) });
async function twilio(env: Env, path: string, params: Record<string, string>, sig?: string) {
  const s = sig ?? (await twilioSignature(TOKEN, BASE + path, params));
  return call(env, path, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": s }, body: new URLSearchParams(params).toString() });
}

// Utterances from the staged call: Alex on channel 0 (owner), everyone else on channel 1 (customer).
const utterances = t1.split("\n").map((l) => l.match(/^\[(\d\d):(\d\d):(\d\d)\] ([^:]+): (.*)$/)).filter(Boolean)
  .map((m) => ({ start: +m![1] * 3600 + +m![2] * 60 + +m![3] + 0.4, channel: m![4] === "Alex Rivera" ? 0 : 1, transcript: m![5] }));
// The same record with every customer-side speaker named as the contact, as a two-channel transcript labels them.
const rec2 = JSON.parse(JSON.stringify(rec), (k, v) => (k === "speaker" && v !== "Alex Rivera" ? "Dana Ruiz" : v));

let fake: FakeAnthropic; let oa: FakeOpenAI; const realFetch = globalThis.fetch;
const seen: { url: string; method: string; auth: string | null; body?: string }[] = [];
before(async () => {
  fake = await startFakeAnthropic(); process.env.ANTHROPIC_BASE_URL = fake.url; oa = await startFakeOpenAI();
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    const method = init.method ?? (input instanceof Request ? input.method : "GET");
    if (url.startsWith(fake.url) || url.startsWith(oa.url)) return realFetch(input, init);
    seen.push({ url, method, auth: new Headers(init.headers).get("authorization"), body: typeof init.body === "string" ? init.body : undefined });
    if (url.endsWith("/Calls.json")) return Response.json({ sid: CALL, status: "queued" }, { status: 201 });
    if (/\/Recordings\/RE[0-9a-f]{32}\.wav/.test(url)) return new Response(new Uint8Array([82, 73, 70, 70, 1, 2, 3]));
    if (/\/Recordings\/RE[0-9a-f]{32}\.json/.test(url) && method === "DELETE") return new Response(null, { status: 204 });
    if (url.startsWith("https://api.deepgram.com/v1/listen")) return Response.json({ results: { utterances } });
    if (url.startsWith("https://boomi.example/")) return new Response("ok");
    if (url.startsWith("https://ntfy.example/")) return new Response("ok");
    return new Response("unexpected " + url, { status: 500 });
  }) as typeof fetch;
});
after(() => { globalThis.fetch = realFetch; fake.close(); oa.close(); });

test("call routes answer 501 until configured, 401 without the owner token", async () => {
  assert.equal((await call({}, "/v1/calls/dial", { method: "POST", body: "{}" })).status, 501);
  assert.equal((await call(envWith(), "/v1/calls/dial", { method: "POST", body: "{}" })).status, 401);
  assert.equal((await call(envWith(), "/v1/calls/ingest", { method: "POST", headers: { authorization: "Bearer nope" }, body: "{}" })).status, 401);
});

test("Twilio webhooks reject a bad signature", async () => {
  const r = await twilio(envWith(), "/twilio/voice", { CallSid: CALL, From: CUSTOMER, AccountSid: SID }, "bad");
  assert.equal(r.status, 403);
});

test("inbound call: notice, dual-channel recording, forwarded to the owner", async () => {
  const env = envWith();
  const r = await twilio(env, "/twilio/voice", { CallSid: CALL, From: CUSTOMER, AccountSid: SID });
  const x = await r.text();
  assert.equal(r.status, 200);
  assert.match(x, /<Say>This call is recorded/);
  assert.match(x, /record="record-from-answer-dual"/);
  assert.match(x, new RegExp(`recordingStatusCallback="${BASE}/twilio/recording"`));
  assert.match(x, new RegExp(`<Number>\\${OWNER}</Number>`));
  const meta = JSON.parse((await (env.STORE_KV as any).mem.text(`calls/${CALL}.json`))!);
  assert.deepEqual([meta.direction, meta.owner_channel, meta.customer_number], ["inbound", 1, CUSTOMER]);
});

test("dial validates the number and starts a Twilio call to the owner", async () => {
  const env = envWith();
  assert.equal((await owner(env, "/v1/calls/dial", { to: "12345" })).status, 400);
  seen.length = 0;
  const r = await owner(env, "/v1/calls/dial", { to: CUSTOMER });
  assert.deepEqual(await r.json(), { call_sid: CALL, status: "queued" });
  const form = new URLSearchParams(seen[0].body);
  assert.equal(form.get("To"), OWNER);
  assert.equal(form.get("Url"), `${BASE}/twilio/bridge?to=${encodeURIComponent(CUSTOMER)}`);
  const b = await twilio(env, `/twilio/bridge?to=${encodeURIComponent(CUSTOMER)}`, { CallSid: CALL, AccountSid: SID });
  assert.match(await b.text(), new RegExp(`<Number>\\${CUSTOMER}</Number>`));
});

test("formatTranscript orders both channels by time with speaker names", () => {
  const t = formatTranscript([{ start: 5.2, channel: 1, transcript: "Hi there." }, { start: 1, channel: 0, transcript: " Hello  you. " }],
    ["Owner", "Customer"], ["note"]);
  assert.equal(t, "# note\n\n[00:00:01] Owner: Hello you.\n[00:00:05] Customer: Hi there.\n");
});

test("full flow: recording webhook -> orchestrator -> ingest -> notify -> signed review page -> approve", async () => {
  const env = envWith({ RECORDING_WEBHOOK_URL: "https://boomi.example/ws/cts", RECORDING_WEBHOOK_AUTH: "Basic eHg6eXk=", NTFY_URL: "https://ntfy.example/topic" });
  const mem = (env.STORE_KV as any).mem;
  await owner(env, "/v1/contacts", { phone: CUSTOMER, name: "Dana Ruiz", slug: "larkspur" });
  await owner(env, "/v1/calls/dial", { to: CUSTOMER });

  seen.length = 0; waits.length = 0;
  const w = await twilio(env, "/twilio/recording", { CallSid: CALL, RecordingSid: REC, RecordingStatus: "completed", RecordingDuration: "300", RecordingChannels: "2", AccountSid: SID });
  assert.equal(w.status, 204);
  await Promise.all(waits);
  const fwd = seen.find((s) => s.url === "https://boomi.example/ws/cts")!;
  assert.equal(fwd.auth, "Basic eHg6eXk=");
  assert.deepEqual(JSON.parse(fwd.body!), { recording_sid: REC, call_sid: CALL, duration: 300, channels: 2 });

  fake.replies = [rec2];
  const r = await owner(env, "/v1/calls/ingest", { recording_sid: REC, call_sid: CALL });
  const s: any = await r.json();
  assert.equal(r.status, 200, JSON.stringify(s));
  assert.equal(s.passed, true, JSON.stringify(s.failures));
  assert.equal(s.customer, "larkspur");
  assert.deepEqual(s.calls_merged, [1]);
  assert.ok(![...mem.data.keys()].some((k) => k.startsWith("recordings/")), "no audio kept by default");
  assert.match(mem.data.get(`transcripts/${CALL}.txt`), /\[00:00:05\] Alex Rivera: Thanks for making time/);
  assert.ok(seen.some((x) => x.method === "DELETE" && x.url.includes(REC)), "Twilio's copy is deleted");

  // Private index: unsigned 403, signed lists the call with its duration and a signed review link.
  assert.equal((await call(env, "/calls")).status, 403);
  assert.equal((await call(env, "/calls?sig=nope")).status, 403);
  const idx = new URL(await callsLink(new Request(BASE + "/"), env));
  const ix = await call(env, idx.pathname + idx.search);
  const ixh = await ix.text();
  assert.equal(ix.status, 200);
  assert.match(ixh, /Dana Ruiz/); assert.match(ixh, /5:00/); assert.match(ixh, /passed/);
  assert.match(ixh, new RegExp(`/review/${s.review_id}\\?exp=\\d+&amp;sig=`));

  const n: any = await (await owner(env, "/v1/calls/notify", { review_id: s.review_id })).json();
  assert.equal(n.sent, "ntfy");
  const push = seen.filter((x) => x.url.startsWith("https://ntfy.example/")).pop()!;
  assert.doesNotMatch(push.body!, /NetSuite/, "push carries the link only, no call content");

  const link = new URL(s.review_url);
  assert.equal((await call(env, link.pathname)).status, 403, "no signature");
  assert.equal((await call(env, link.pathname + link.search.replace(/sig=(.)/, (_m, c: string) => `sig=${c === "x" ? "y" : "x"}`))).status, 403, "bad signature");
  const page = await call(env, link.pathname + link.search);
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.match(html, /<mark>Inventory changes in NetSuite should show up in Shopify within five minutes\.<\/mark>/);
  assert.match(html, /Approve spec/);
  const ap = await call(env, link.pathname + link.search, { method: "POST" });
  assert.equal(ap.status, 303);
  assert.match(await (await call(env, link.pathname + link.search)).text(), /Approved 20/);

  // A second call from the same customer merges onto the passed record with ONE model call.
  const CALL2 = "CA" + "4".repeat(32), REC2 = "RE" + "5".repeat(32);
  await twilio(env, "/twilio/voice", { CallSid: CALL2, From: CUSTOMER, AccountSid: SID });
  const before = fake.requests.length;
  const s2: any = await (await owner(env, "/v1/calls/ingest", { recording_sid: REC2, call_sid: CALL2 })).json();
  assert.equal(s2.passed, true, JSON.stringify(s2.failures));
  assert.deepEqual([s2.customer, s2.call_number, s2.calls_merged], ["larkspur", 2, [1, 2]]);
  assert.equal(fake.requests.length - before, 1);
  // Inbound: the customer is channel 0, the owner channel 1.
  assert.match(mem.data.get(`transcripts/${CALL2}.txt`), /\[00:00:05\] Dana Ruiz: Thanks for making time/);
});

test("alert sends a short message to the push channel", async () => {
  const env = envWith({ NTFY_URL: "https://ntfy.example/topic", NTFY_TOKEN: "tk_test" });
  assert.equal((await owner(env, "/v1/calls/alert", {})).status, 400);
  seen.length = 0;
  assert.deepEqual(await (await owner(env, "/v1/calls/alert", { message: "ingest failed: Deepgram 401" })).json(), { sent: "ntfy" });
  assert.equal(seen[0].body, "ingest failed: Deepgram 401");
  assert.equal(seen[0].auth, "Bearer tk_test", "ntfy account token sent");
});

test("ingest refuses a call it never saw and a malformed SID", async () => {
  const env = envWith();
  assert.equal((await owner(env, "/v1/calls/ingest", { call_sid: "../x" })).status, 400);
  assert.equal((await owner(env, "/v1/calls/ingest", { call_sid: "CA" + "9".repeat(32), recording_sid: REC })).status, 404);
});

test("dialTarget: US numbers only, no premium, short or Caribbean codes; regions from config", () => {
  const env = envWith();
  assert.equal(dialTarget(env, "(919) 555-0177"), "+19195550177");
  assert.equal(dialTarget(env, "1 919 555 0177"), "+19195550177");
  assert.equal(dialTarget(env, "+1 919.555.0177"), "+19195550177");
  for (const bad of ["", "411", "911", "+44 20 7946 0000", "900 555 0100", "976 555 0100", "876 555 0100", "809 555 0100",
    "019 555 0100", "919 055 0100", "919 411 0100", "abc", OWNER, NUMBER, "416 555 0100"])
    assert.throws(() => dialTarget(env, bad), (e: any) => e.status === 400, bad);
  assert.equal(dialTarget(envWith({ DIAL_REGIONS: "US,CA" }), "416 555 0100"), "+14165550100");
});

test("Call box on the signed /calls page rings the owner first; errors and rate limit shown", async () => {
  const env = envWith({ DIAL_MAX_PER_HOUR: "1" });
  const idx = new URL(await callsLink(new Request(BASE + "/"), env));
  const page = await (await call(env, idx.pathname + idx.search)).text();
  assert.match(page, /<form method="post" action="\/calls\?sig=/);
  assert.doesNotMatch(page, /review-secret/, "the owner secret is never in the page");
  const post = async (to: string, origin = BASE, path = idx.pathname + idx.search) => {
    const r = await call(env, path, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", origin }, body: new URLSearchParams({ to }).toString() });
    if (r.status !== 303) return r;
    const loc = new URL(r.headers.get("location")!); return call(env, loc.pathname + loc.search);  // follow the redirect
  };
  assert.equal((await post("919 555 0177", BASE, "/calls")).status, 403, "unsigned");
  assert.equal((await post("919 555 0177", "https://evil.example")).status, 403, "cross-site");
  assert.match(await (await post("900 555 0100")).text(), /Could not call: premium numbers/);
  seen.length = 0;
  assert.match(await (await post("919 555 0177")).text(), /Ringing your phone/);
  const form = new URLSearchParams(seen.find((x) => x.url.endsWith("/Calls.json"))!.body);
  assert.equal(form.get("To"), OWNER);
  assert.equal(form.get("Url"), `${BASE}/twilio/bridge?to=${encodeURIComponent("+19195550177")}`);
  assert.match(await (await post("919 555 0178")).text(), /limit of 1 calls per hour/);
});

test("owner calls the Twilio number: keypad menu, then a recorded bridge; others are forwarded", async () => {
  const env = envWith();
  const passed = { StirVerstat: "TN-Validation-Passed-A" };
  const menu = await (await twilio(env, "/twilio/voice", { CallSid: CALL, From: OWNER, AccountSid: SID, ...passed })).text();
  assert.match(menu, /<Gather input="dtmf" finishOnKey="#"[^>]*action="https:\/\/calls\.example\/twilio\/owner-dial"/);
  assert.match(menu, /Enter the number to call, then press pound/);
  const spoof = await (await twilio(env, "/twilio/voice", { CallSid: CALL, From: OWNER, AccountSid: SID })).text();
  assert.match(spoof, /could not be verified/, "no STIR attestation, no dial-out");
  const br = await (await twilio(env, "/twilio/owner-dial", { CallSid: CALL, From: OWNER, AccountSid: SID, Digits: "9195550177", ...passed })).text();
  assert.match(br, /record="record-from-answer-dual"/);
  assert.match(br, /<Number>\+19195550177<\/Number>/);
  const meta = JSON.parse((await (env.STORE_KV as any).mem.text(`calls/${CALL}.json`))!);
  assert.deepEqual([meta.direction, meta.owner_channel, meta.customer_number], ["outbound", 0, "+19195550177"]);
  assert.match(await (await twilio(env, "/twilio/owner-dial", { CallSid: CALL, From: OWNER, AccountSid: SID, Digits: "9005550100", ...passed })).text(), /Sorry, premium/);
  assert.equal((await twilio(env, "/twilio/owner-dial", { CallSid: CALL, From: CUSTOMER, AccountSid: SID, Digits: "9195550177" })).status, 403);
  assert.match(await (await twilio(env, "/twilio/voice", { CallSid: CALL, From: CUSTOMER, AccountSid: SID })).text(), new RegExp(`<Number>\\${OWNER}</Number>`));
});

test("workerModels: Anthropic by default; openai-compatible from config; merges may stay on Claude", () => {
  assert.deepEqual(workerModels({ ANTHROPIC_API_KEY: "ak", MODEL: "m" }), { extract: { provider: "anthropic", apiKey: "ak", model: "m" } });
  assert.throws(() => workerModels({}), /not configured: ANTHROPIC_API_KEY/);
  const env = { PROVIDER: "openai-compatible", BASE_URL: "https://student.example/v1", MODEL: "student-8b", PROVIDER_API_KEY: "pk" };
  assert.deepEqual(workerModels(env), { extract: { provider: "openai-compatible", baseUrl: "https://student.example/v1", model: "student-8b", apiKey: "pk", jsonMode: undefined } });
  assert.throws(() => workerModels({ ...env, MERGE_PROVIDER: "anthropic" }), /ANTHROPIC_API_KEY/);
  const m = workerModels({ ...env, MERGE_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "ak" });
  assert.deepEqual(m.merge, { provider: "anthropic", apiKey: "ak", model: undefined });
  assert.throws(() => workerModels({ PROVIDER: "openai-compatible", MODEL: "x" }), /BASE_URL/);
  assert.throws(() => workerModels({ PROVIDER: "claude-code" }), /anthropic or openai-compatible/);
});

test("ingest with PROVIDER=openai-compatible needs no Anthropic key and calls the configured server", async () => {
  const env = envWith({ ANTHROPIC_API_KEY: undefined, PROVIDER: "openai-compatible", BASE_URL: oa.url, MODEL: "student-8b" });
  await owner(env, "/v1/contacts", { phone: CUSTOMER, name: "Dana Ruiz", slug: "larkspur" });
  await owner(env, "/v1/calls/dial", { to: CUSTOMER });
  oa.replies = [rec2]; oa.requests = []; const before = fake.requests.length;
  const s: any = await (await owner(env, "/v1/calls/ingest", { recording_sid: REC, call_sid: CALL })).json();
  assert.equal(s.passed, true, JSON.stringify(s));
  assert.equal(oa.requests.length, 1);
  assert.equal(oa.requests[0].body.model, "student-8b");
  assert.equal(fake.requests.length, before, "no Anthropic request");
});
