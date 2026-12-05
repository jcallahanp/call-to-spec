// Automatic call recording -> transcript -> spec. Optional: every route here answers 501 until its settings exist.
// Flow (docs/calls.md):
//   Twilio call (bridge from the owner's phone, or inbound to the Twilio number), recorded in two channels
//   -> Twilio posts "recording completed" to /twilio/recording (signature checked)
//   -> forwarded to RECORDING_WEBHOOK_URL (an orchestrator, e.g. Boomi) or ingested right away
//   -> POST /v1/calls/ingest: download recording, transcribe per channel, delete the audio (kept only if KEEP_RECORDINGS=true), run the pipeline
//      over all calls of that customer, store record + SPEC + questions, return a summary
//   -> POST /v1/calls/notify: email the owner a signed review link and the open-questions draft.
import { check, extract, questionsMd, run, specMd, type ProviderConfig, type RecordV2 } from "call-to-spec";
import { json as getJson, kvStore, putJson, r2Store, type KVLike, type R2Like, type Store } from "./store.js";

export interface Mailer { send(msg: { to: string; from: string; subject: string; text: string }): Promise<unknown> }
export interface Env {
  STORE?: R2Like; STORE_KV?: KVLike;
  TWILIO_ACCOUNT_SID?: string; TWILIO_AUTH_TOKEN?: string; TWILIO_NUMBER?: string;
  OWNER_PHONE?: string; OWNER_NAME?: string; RECORDING_NOTICE?: string; KEEP_RECORDINGS?: string;
  DIAL_REGIONS?: string; DIAL_MAX_PER_HOUR?: string; OWNER_DIAL_STIR?: string;
  DEEPGRAM_API_KEY?: string; DEEPGRAM_MODEL?: string;
  ANTHROPIC_API_KEY?: string; MODEL?: string;
  // Model switch (docs/models.md): PROVIDER anthropic (default) | openai-compatible (BASE_URL, MODEL, optional PROVIDER_API_KEY,
  // JSON_MODE). MERGE_PROVIDER / MERGE_MODEL / MERGE_BASE_URL pick another model for merges (e.g. merges stay on Claude).
  PROVIDER?: string; BASE_URL?: string; PROVIDER_API_KEY?: string; JSON_MODE?: string;
  MERGE_PROVIDER?: string; MERGE_MODEL?: string; MERGE_BASE_URL?: string;
  REVIEW_SECRET?: string; PUBLIC_URL?: string;
  RECORDING_WEBHOOK_URL?: string; RECORDING_WEBHOOK_AUTH?: string;
  MAILER?: Mailer; NOTIFY_EMAIL_TO?: string; NOTIFY_EMAIL_FROM?: string; NTFY_URL?: string; NTFY_TOKEN?: string;
  // Build kick-off (build.ts): approval -> orchestrator (APPROVAL_WEBHOOK_URL) or straight to a PR in BUILDS_REPO.
  APPROVAL_WEBHOOK_URL?: string; APPROVAL_WEBHOOK_AUTH?: string; BUILDS_REPO?: string; BUILDS_GITHUB_TOKEN?: string; BUILDS_BASE?: string;
}
export interface Ctx { waitUntil(p: Promise<unknown>): void }

export class CallsError extends Error { constructor(public status: number, message: string) { super(message); } }
export const need = (cond: unknown, what: string): void => { if (!cond) throw new CallsError(501, `not configured: ${what}`); };

export const RECORDING_TTL_DAYS = 90;
const MAX_CALLS = 6;
const E164 = /^\+[1-9]\d{6,14}$/;
const SID = (p: string) => new RegExp(`^${p}[0-9a-f]{32}$`);

// ---------- small crypto helpers (WebCrypto, works in Workers and Node) ----------
const enc = new TextEncoder();
const b64 = (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const b64url = (buf: ArrayBuffer) => b64(buf).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export async function hmac(alg: "SHA-1" | "SHA-256", key: string, msg: string): Promise<ArrayBuffer> {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: alg }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", k, enc.encode(msg));
}
/** Constant-time string compare. */
export function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export function store(env: Env): Store {
  if (env.STORE) return r2Store(env.STORE);
  if (env.STORE_KV) return kvStore(env.STORE_KV);
  throw new CallsError(501, "not configured: bind an R2 bucket as STORE (or a KV namespace as STORE_KV)");
}

/** Bearer REVIEW_SECRET for the owner/orchestrator endpoints. */
export function requireOwner(req: Request, env: Env): void {
  need(env.REVIEW_SECRET, "REVIEW_SECRET");
  const h = req.headers.get("authorization") ?? "";
  if (!same(h, `Bearer ${env.REVIEW_SECRET}`)) throw new CallsError(401, "send Authorization: Bearer <REVIEW_SECRET>");
}

// ---------- Twilio ----------
/** X-Twilio-Signature: base64(HMAC-SHA1(authToken, url + sorted(key+value)...)). */
export async function twilioSignature(token: string, url: string, params: Record<string, string>): Promise<string> {
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
  return b64(await hmac("SHA-1", token, data));
}

async function twilioForm(req: Request, env: Env): Promise<Record<string, string>> {
  need(env.TWILIO_AUTH_TOKEN, "TWILIO_AUTH_TOKEN");
  const params = Object.fromEntries(new URLSearchParams(await req.text())) as Record<string, string>;
  const sig = req.headers.get("x-twilio-signature") ?? "";
  const url = publicUrl(req, env, new URL(req.url).pathname + new URL(req.url).search);
  if (!same(sig, await twilioSignature(env.TWILIO_AUTH_TOKEN!, url, params))) throw new CallsError(403, "bad Twilio signature");
  if (env.TWILIO_ACCOUNT_SID && params.AccountSid && params.AccountSid !== env.TWILIO_ACCOUNT_SID) throw new CallsError(403, "wrong account");
  return params;
}

const xml = (s: string) => s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!);
const twiml = (body: string) => new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`,
  { headers: { "content-type": "text/xml", "cache-control": "no-store" } });

function publicUrl(req: Request, env: Env, path: string): string {
  const base = (env.PUBLIC_URL ?? new URL(req.url).origin).replace(/\/$/, "");
  return base + path;
}

const NOTICE = "This call is recorded so we can write down your requirements accurately.";
function dialTwiml(req: Request, env: Env, number: string): Response {
  const cb = publicUrl(req, env, "/twilio/recording");
  return twiml(`<Say>${xml(env.RECORDING_NOTICE ?? NOTICE)}</Say>` +
    `<Dial callerId="${xml(env.TWILIO_NUMBER!)}" record="record-from-answer-dual" recordingStatusCallback="${xml(cb)}" ` +
    `recordingStatusCallbackEvent="completed" recordingStatusCallbackMethod="POST"><Number>${xml(number)}</Number></Dial>`);
}

interface CallMeta { call_sid: string; direction: "outbound" | "inbound"; customer_number: string; owner_channel: 0 | 1; started_at: string; duration?: number }

/** POST /v1/calls/dial {to}: Twilio rings the owner's phone; when answered, /twilio/bridge dials `to`. */
export async function dial(req: Request, env: Env, b: any): Promise<{ call_sid: string; status: string }> {
  need(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_NUMBER, "TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_NUMBER");
  need(env.OWNER_PHONE, "OWNER_PHONE");
  const to = dialTarget(env, b?.to);
  await dialBudget(env);
  const url = publicUrl(req, env, `/twilio/bridge?to=${encodeURIComponent(to)}`);
  const r = await twilioApi(env, "/Calls.json", { To: env.OWNER_PHONE!, From: env.TWILIO_NUMBER!, Url: url, Method: "POST" });
  await putJson(store(env), `calls/${r.sid}.json`, { call_sid: r.sid, direction: "outbound", customer_number: to, owner_channel: 0, started_at: new Date().toISOString() } satisfies CallMeta);
  return { call_sid: r.sid, status: r.status };
}

// ---------- outbound number rules (anti toll fraud) ----------
// Only North American Numbering Plan (+1) numbers, and only the regions in DIAL_REGIONS (default "US").
// Never: premium (900, 976), N11 and other short codes, invalid area/exchange codes, Caribbean +1 countries.
const CARIBBEAN = new Set("242 246 264 268 284 345 441 473 649 658 664 721 758 767 784 809 829 849 868 869 876".split(" "));
const CANADA = new Set(("204 226 236 249 250 257 263 273 289 306 343 354 365 367 368 382 387 403 416 418 428 431 437 438 450 460 468 474 " +
  "506 514 519 548 579 581 584 587 600 604 613 622 639 647 672 683 705 709 742 753 778 780 782 807 819 825 867 873 879 902 905 942").split(" "));
const PREMIUM = new Set(["900", "976"]);

/** Normalise "(919) 555-0123", "9195550123", "+1 919 555 0123" to +19195550123, or throw 400 with the reason. */
export function dialTarget(env: Env, raw: unknown): string {
  if (typeof raw !== "string" || raw.length > 30) throw new CallsError(400, "enter a phone number");
  const digits = raw.replace(/[\s().-]/g, "");
  if (!/^\+?\d+$/.test(digits)) throw new CallsError(400, "use digits only, like 919 555 0123");
  let n = digits.startsWith("+") ? digits : digits.length === 10 ? "+1" + digits : digits.length === 11 && digits[0] === "1" ? "+" + digits : "";
  if (!n.startsWith("+1") || n.length !== 12) throw new CallsError(400, "only US numbers: 10 digits, or +1 and 10 digits");
  const area = n.slice(2, 5), exch = n.slice(5, 8);
  if (!/^[2-9]\d\d$/.test(area) || !/^[2-9]\d\d$/.test(exch) || area[1] === area[2] && area[1] === "1" || exch.slice(1) === "11")
    throw new CallsError(400, "not a valid US number");
  if (PREMIUM.has(area)) throw new CallsError(400, "premium numbers cannot be called");
  const regions = new Set((env.DIAL_REGIONS ?? "US").toUpperCase().split(",").map((x) => x.trim()));
  const region = CARIBBEAN.has(area) ? "CARIBBEAN" : CANADA.has(area) ? "CA" : "US";
  if (region === "CARIBBEAN" || !regions.has(region)) throw new CallsError(400, `calls to this region (${region}) are not allowed`);
  if (n === env.OWNER_PHONE || n === env.TWILIO_NUMBER) throw new CallsError(400, "that is your own number");
  return n;
}

/** At most DIAL_MAX_PER_HOUR (default 10) outbound calls per clock hour. */
async function dialBudget(env: Env): Promise<void> {
  const s = store(env); const key = `ratelimit/dial-${new Date().toISOString().slice(0, 13)}`;
  const used = Number((await s.text(key)) ?? "0"), max = Number(env.DIAL_MAX_PER_HOUR ?? "10");
  if (used >= max) throw new CallsError(429, `limit of ${max} calls per hour reached`);
  await s.put(key, String(used + 1), { ttlDays: 1 });
}

async function twilioApi(env: Env, path: string, form?: Record<string, string>, method = form ? "POST" : "GET"): Promise<any> {
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}${path}`, {
    method, headers: { authorization: "Basic " + btoa(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`),
      ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}) },
    body: form ? new URLSearchParams(form).toString() : undefined });
  if (method === "DELETE") return { ok: r.ok };
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new CallsError(502, `Twilio ${r.status}: ${j.message ?? ""}`);
  return j;
}

/** POST /twilio/bridge?to= (Twilio webhook, outbound leg answered by the owner). */
export async function bridge(req: Request, env: Env): Promise<Response> {
  const p = await twilioForm(req, env);
  const to = new URL(req.url).searchParams.get("to") ?? "";
  if (!E164.test(to)) throw new CallsError(400, "bad to");
  if (p.CallSid && !(await store(env).text(`calls/${p.CallSid}.json`)))  // dialled by Twilio directly, not via /v1/calls/dial
    await putJson(store(env), `calls/${p.CallSid}.json`, { call_sid: p.CallSid, direction: "outbound", customer_number: to, owner_channel: 0, started_at: new Date().toISOString() } satisfies CallMeta);
  return dialTwiml(req, env, to);
}

/** POST /twilio/voice (the Twilio number's Voice URL): a customer calls in; forward to the owner, recorded. */
export async function inbound(req: Request, env: Env): Promise<Response> {
  const p = await twilioForm(req, env);
  need(env.OWNER_PHONE && env.TWILIO_NUMBER, "OWNER_PHONE, TWILIO_NUMBER");
  if (p.From === env.OWNER_PHONE) {
    if (!ownerVerified(env, p)) return twiml(`<Say>${xml("This number could not be verified. Goodbye.")}</Say><Hangup/>`);
    return twiml(`<Gather input="dtmf" finishOnKey="#" timeout="10" numDigits="15" action="${xml(publicUrl(req, env, "/twilio/owner-dial"))}" method="POST">` +
      `<Say>Enter the number to call, then press pound.</Say></Gather><Say>No number entered. Goodbye.</Say><Hangup/>`);
  }
  if (p.CallSid) await putJson(store(env), `calls/${p.CallSid}.json`, { call_sid: p.CallSid, direction: "inbound",
    customer_number: p.From ?? "", owner_channel: 1, started_at: new Date().toISOString() } satisfies CallMeta);
  return dialTwiml(req, env, env.OWNER_PHONE!);
}

/** Caller ID can be spoofed: require the carrier's STIR/SHAKEN "passed" attestation unless OWNER_DIAL_STIR=off. */
function ownerVerified(env: Env, p: Record<string, string>): boolean {
  return env.OWNER_DIAL_STIR === "off" || /^TN-Validation-Passed/.test(p.StirVerstat ?? "");
}

/** POST /twilio/owner-dial (Gather action): the owner keyed a number; bridge to it, recorded. */
export async function ownerDial(req: Request, env: Env): Promise<Response> {
  const p = await twilioForm(req, env);
  need(env.OWNER_PHONE && env.TWILIO_NUMBER, "OWNER_PHONE, TWILIO_NUMBER");
  if (p.From !== env.OWNER_PHONE || !ownerVerified(env, p)) throw new CallsError(403, "owner only");
  let to: string;
  try { to = dialTarget(env, p.Digits ?? ""); await dialBudget(env); }
  catch (e: any) { return twiml(`<Say>${xml(`Sorry, ${e?.message ?? "that number cannot be called"}. Goodbye.`)}</Say><Hangup/>`); }
  if (p.CallSid) await putJson(store(env), `calls/${p.CallSid}.json`, { call_sid: p.CallSid, direction: "outbound",
    customer_number: to, owner_channel: 0, started_at: new Date().toISOString() } satisfies CallMeta);
  return dialTwiml(req, env, to);
}

/** POST /twilio/recording (Twilio recordingStatusCallback). Forward to the orchestrator, or ingest here. */
export async function recordingReady(req: Request, env: Env, ctx: Ctx): Promise<Response> {
  const p = await twilioForm(req, env);
  if (p.RecordingStatus && p.RecordingStatus !== "completed") return new Response(null, { status: 204 });
  const event = { recording_sid: p.RecordingSid, call_sid: p.CallSid, duration: Number(p.RecordingDuration ?? 0), channels: Number(p.RecordingChannels ?? 0) };
  if (p.CallSid && SID("CA").test(p.CallSid)) {  // remember the duration for the /calls index
    const s = store(env); const meta = await getJson<CallMeta>(s, `calls/${p.CallSid}.json`);
    if (meta) await putJson(s, `calls/${p.CallSid}.json`, { ...meta, duration: event.duration });
  }
  if (env.RECORDING_WEBHOOK_URL) {
    ctx.waitUntil(fetch(env.RECORDING_WEBHOOK_URL, { method: "POST", body: JSON.stringify(event),
      headers: { "content-type": "application/json", ...(env.RECORDING_WEBHOOK_AUTH ? { authorization: env.RECORDING_WEBHOOK_AUTH } : {}) } })
      .then((r) => r.body?.cancel()).catch(() => undefined));
  } else {
    ctx.waitUntil(ingest(req, env, event).then((s) => notify(req, env, { review_id: s.review_id })).catch(() => undefined));
  }
  return new Response(null, { status: 204 });
}

// ---------- Deepgram ----------
export interface Utterance { start: number; channel: number; transcript: string }
const hms = (s: number) => [Math.floor(s / 3600), Math.floor(s / 60) % 60, Math.floor(s) % 60].map((n) => String(n).padStart(2, "0")).join(":");

/** Two-channel utterances -> "[hh:mm:ss] Name: text" lines (the transcript format the engine reads). */
export function formatTranscript(utts: Utterance[], names: [string, string], header: string[]): string {
  const lines = [...utts].filter((u) => u.transcript.trim()).sort((a, b) => a.start - b.start)
    .map((u) => `[${hms(u.start)}] ${names[u.channel] ?? `Speaker ${u.channel}`}: ${u.transcript.trim().replace(/\s+/g, " ")}`);
  return [...header.map((h) => `# ${h}`), "", ...lines, ""].join("\n");
}

async function transcribe(env: Env, audio: ArrayBuffer, type: string): Promise<Utterance[]> {
  need(env.DEEPGRAM_API_KEY, "DEEPGRAM_API_KEY");
  const q = new URLSearchParams({ model: env.DEEPGRAM_MODEL ?? "nova-3", multichannel: "true", utterances: "true", smart_format: "true", punctuate: "true" });
  const r = await fetch(`https://api.deepgram.com/v1/listen?${q}`, { method: "POST", body: audio,
    headers: { authorization: `Token ${env.DEEPGRAM_API_KEY}`, "content-type": type } });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new CallsError(502, `Deepgram ${r.status}: ${j.err_msg ?? j.message ?? ""}`);
  return (j.results?.utterances ?? []).map((u: any) => ({ start: Number(u.start), channel: Number(u.channel ?? 0), transcript: String(u.transcript ?? "") }));
}

// ---------- customers ----------
export const slugify = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "unknown";
interface Contact { slug: string; name: string }
interface CustomerCalls { slug: string; calls: { call_sid: string; at: string }[] }

async function customerFor(s: Store, phone: string): Promise<Contact> {
  const c = E164.test(phone) ? await getJson<Contact>(s, `contacts/${phone}.json`) : null;
  return c ?? { slug: `unknown-${phone.replace(/\D/g, "").slice(-4) || "0000"}`, name: "Customer" };
}

/** POST /v1/contacts {phone, name}: map a phone number to a customer so its calls merge into one spec. */
export async function addContact(env: Env, b: any): Promise<unknown> {
  if (typeof b?.phone !== "string" || !E164.test(b.phone) || typeof b?.name !== "string" || !b.name.trim()) throw new CallsError(400, "need phone (E.164) and name");
  const c: Contact = { slug: typeof b.slug === "string" && b.slug.trim() ? slugify(b.slug) : slugify(b.name), name: b.name.trim().slice(0, 100) };
  await putJson(store(env), `contacts/${b.phone}.json`, c);
  return c;
}

// ---------- model config ----------
/** Worker env -> provider config for extract and merge steps. claude-code is Node-only, so not offered here. */
export function workerModels(env: Env): { extract: ProviderConfig; merge?: ProviderConfig } {
  const one = (provider: string | undefined, model: string | undefined, baseUrl: string | undefined, what: string): ProviderConfig => {
    const p = provider || "anthropic";
    if (p === "anthropic") { need(env.ANTHROPIC_API_KEY, "ANTHROPIC_API_KEY"); return { provider: "anthropic", apiKey: env.ANTHROPIC_API_KEY, model }; }
    if (p !== "openai-compatible") throw new CallsError(501, `${what} must be anthropic or openai-compatible in the Worker`);
    need(baseUrl && model, `${what === "PROVIDER" ? "" : "MERGE_"}BASE_URL and ${what === "PROVIDER" ? "" : "MERGE_"}MODEL`);
    return { provider: "openai-compatible", baseUrl, model, apiKey: env.PROVIDER_API_KEY,
      jsonMode: (env.JSON_MODE as ProviderConfig["jsonMode"]) || undefined };
  };
  const extract = one(env.PROVIDER, env.MODEL, env.BASE_URL, "PROVIDER");
  if (!env.MERGE_PROVIDER && !env.MERGE_MODEL && !env.MERGE_BASE_URL) return { extract };
  const mp = env.MERGE_PROVIDER || env.PROVIDER, same = (mp || "anthropic") === (env.PROVIDER || "anthropic");
  return { extract, merge: one(mp, env.MERGE_MODEL || (same ? env.MODEL : undefined), env.MERGE_BASE_URL || (same ? env.BASE_URL : undefined), "MERGE_PROVIDER") };
}

// ---------- ingest ----------
export interface IngestSummary { review_id: string; customer: string; call_sid: string; call_number: number; calls_merged: number[];
  passed: boolean; failures: string[]; requirements: number; open_questions: number; review_url: string | null }

/** POST /v1/calls/ingest {recording_sid, call_sid}. Idempotent per call: a stored transcript is reused. */
export async function ingest(req: Request, env: Env, b: any): Promise<IngestSummary> {
  const s = store(env);
  const models = workerModels(env);
  const callSid = b?.call_sid, recSid = b?.recording_sid;
  if (typeof callSid !== "string" || !SID("CA").test(callSid)) throw new CallsError(400, "call_sid must be a Twilio Call SID");
  const meta = await getJson<CallMeta>(s, `calls/${callSid}.json`);
  if (!meta) throw new CallsError(404, "unknown call (no record of it starting through this Worker)");
  const who = await customerFor(s, meta.customer_number);
  const owner = env.OWNER_NAME ?? "Owner";
  const names: [string, string] = meta.owner_channel === 0 ? [owner, who.name] : [who.name, owner];

  let transcript = await s.text(`transcripts/${callSid}.txt`);
  if (transcript === null) {
    if (typeof recSid !== "string" || !SID("RE").test(recSid)) throw new CallsError(400, "recording_sid must be a Twilio Recording SID");
    need(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN, "TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN");
    // Download by SID from our own account only (never a caller-supplied URL).
    const media = `https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Recordings/${recSid}.wav`;
    const auth = { headers: { authorization: "Basic " + btoa(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`) } };
    let r = await fetch(media + "?RequestedChannels=2", auth);
    if (!r.ok && r.status !== 404) r = await fetch(media, auth);  // a mono recording has no two-channel download
    if (!r.ok) throw new CallsError(502, `Twilio recording ${r.status}`);
    const audio = await r.arrayBuffer();
    const utts = await transcribe(env, audio, "audio/wav");
    transcript = formatTranscript(utts, names, [
      `Call ${meta.direction} on ${meta.started_at.slice(0, 10)}, recorded with notice. Channels: 0 = ${names[0]}, 1 = ${names[1]}.`,
      `Participants: ${names[0]}, ${names[1]}`]);
    await s.put(`transcripts/${callSid}.txt`, transcript, { contentType: "text/plain; charset=utf-8" });
    // Audio is kept only when KEEP_RECORDINGS=true (KV values are capped at 25 MB, about 13 minutes of two-channel audio).
    if (env.KEEP_RECORDINGS === "true" && (s.kind === "r2" || audio.byteLength < 24_000_000))
      await s.put(`recordings/${callSid}.wav`, audio, { contentType: "audio/wav", ttlDays: RECORDING_TTL_DAYS });
    // The transcript is stored: delete Twilio's copy so no audio lingers there.
    await twilioApi(env, `/Recordings/${recSid}.json`, undefined, "DELETE").catch(() => undefined);
  }

  const cc = (await getJson<CustomerCalls>(s, `customers/${who.slug}/calls.json`)) ?? { slug: who.slug, calls: [] };
  if (!cc.calls.some((c) => c.call_sid === callSid)) cc.calls.push({ call_sid: callSid, at: meta.started_at });
  cc.calls.sort((a, b) => a.at.localeCompare(b.at));
  await putJson(s, `customers/${who.slug}/calls.json`, cc);
  const chosen = cc.calls.slice(-MAX_CALLS);
  const texts: string[] = [];
  for (const c of chosen) { const t = await s.text(`transcripts/${c.call_sid}.txt`); if (t) texts.push(t); }

  // Incremental merge: when the last review covered exactly the earlier calls and passed, extract only the new call
  // against it (one model call instead of one per call). Otherwise run the whole pipeline.
  const o = { ...models.extract, merge: models.merge };
  const latest = await getJson<{ review_id: string }>(s, `customers/${who.slug}/latest.json`);
  const prev = latest ? await getJson<any>(s, `reviews/${latest.review_id}.json`) : null;
  const earlier = chosen.slice(0, -1).map((c) => c.call_sid);
  const res = prev?.passed && prev.record && chosen.at(-1)!.call_sid === callSid && JSON.stringify(prev.call_sids) === JSON.stringify(earlier)
    ? await mergeOnto(texts, prev.record as RecordV2, o) : await run(texts, o);
  const ok = !!res.record && !res.failures.some((f) => f.startsWith("schema:"));
  const id = crypto.randomUUID();
  const review = { id, customer: who.slug, customer_name: who.name, call_sids: chosen.map((c) => c.call_sid), created_at: new Date().toISOString(),
    passed: res.passed, failures: res.failures, record: res.record, spec_md: ok ? specMd(res.record!) : null,
    questions_md: ok ? questionsMd(res.record!) : null, approved_at: null as string | null };
  await putJson(s, `reviews/${id}.json`, review);
  await putJson(s, `customers/${who.slug}/latest.json`, { review_id: id, at: review.created_at });
  const rec = res.record as RecordV2 | null;
  return { review_id: id, customer: who.slug, call_sid: callSid, call_number: chosen.findIndex((c) => c.call_sid === callSid) + 1,
    calls_merged: chosen.map((_, i) => i + 1), passed: res.passed, failures: res.failures,
    requirements: rec?.requirements?.length ?? 0, open_questions: rec?.open_questions?.length ?? 0,
    review_url: env.REVIEW_SECRET ? await reviewLink(req, env, id) : null };
}

/** Merge the last call onto a record that already passed for the earlier calls: extract -> check -> one retry. */
async function mergeOnto(texts: string[], previous: RecordV2, o: ProviderConfig & { merge?: ProviderConfig }) {
  const ts = Object.fromEntries(texts.map((t, i) => [i + 1, t])) as Record<number, string>;
  const n = texts.length; let feedback: string | undefined; let record: RecordV2 | null = null; let failures: string[] = [];
  const log: { call: number; attempt: number; seconds: number; failures: string[] }[] = [];
  for (const attempt of [1, 2]) {
    const t0 = Date.now();
    record = await extract(texts[n - 1], { ...(o.merge ?? o), feedback, previous, callNumber: n });
    failures = check(record, ts);
    log.push({ call: n, attempt, seconds: Math.round((Date.now() - t0) / 100) / 10, failures });
    if (!failures.length) break;
    feedback = failures.map((f) => `- ${f}`).join("\n");
  }
  return { record, passed: !failures.length, failures, log };
}

// ---------- review links ----------
const REVIEW_DAYS = 14;
async function reviewSig(env: Env, id: string, exp: number) { return b64url(await hmac("SHA-256", env.REVIEW_SECRET!, `review:${id}:${exp}`)); }
export async function reviewLink(req: Request, env: Env, id: string, now = Date.now()): Promise<string> {
  const exp = Math.floor(now / 1000) + REVIEW_DAYS * 86400;
  return publicUrl(req, env, `/review/${id}?exp=${exp}&sig=${await reviewSig(env, id, exp)}`);
}
export async function checkReviewLink(env: Env, url: URL, id: string): Promise<void> {
  need(env.REVIEW_SECRET, "REVIEW_SECRET");
  const exp = Number(url.searchParams.get("exp")), sig = url.searchParams.get("sig") ?? "";
  if (!Number.isFinite(exp) || exp < Date.now() / 1000) throw new CallsError(403, "link expired or missing");
  if (!same(sig, await reviewSig(env, id, exp))) throw new CallsError(403, "bad link");
}

// ---------- calls index ----------
/** Long-lived signed link to the private index (no expiry; revoke by rotating REVIEW_SECRET). */
async function indexSig(env: Env) { return b64url(await hmac("SHA-256", env.REVIEW_SECRET!, "calls-index:v1")); }
export async function callsLink(req: Request, env: Env): Promise<string> { return publicUrl(req, env, `/calls?sig=${await indexSig(env)}`); }

/** GET /calls?sig=: every ingested call, newest first, each with a fresh signed review link. */
export async function callsIndex(req: Request, env: Env): Promise<Response> {
  need(env.REVIEW_SECRET, "REVIEW_SECRET");
  const url = new URL(req.url), sig = url.searchParams.get("sig") ?? "";
  if (!same(sig, await indexSig(env))) throw new CallsError(403, "bad link");
  let banner = "";
  if (req.method === "POST") {  // the Call box: same signed URL, same origin only
    const origin = req.headers.get("origin");
    if (origin && origin !== new URL(publicUrl(req, env, "/")).origin) throw new CallsError(403, "cross-site request");
    const to = new URLSearchParams(await req.text()).get("to") ?? "";
    const back = new URL(publicUrl(req, env, `/calls?sig=${encodeURIComponent(sig)}`));
    try { back.searchParams.set("ringing", await dial(req, env, { to }).then(() => dialTarget(env, to))); }
    catch (e: any) { back.searchParams.set("error", String(e?.message ?? "error").slice(0, 120)); }
    return Response.redirect(back.toString(), 303);  // post/redirect/get: a reload never dials twice
  }
  const ringing = url.searchParams.get("ringing"), error = url.searchParams.get("error");
  if (ringing) banner = `<p class="ok b">Ringing your phone… answer it and the call to ${h(ringing)} starts.</p>`;
  if (error) banner = `<p class="bad b">Could not call: ${h(error)}</p>`;
  const s = store(env);
  const rows: { at: string; html: string }[] = [];
  for (const key of await s.list("reviews/")) {
    const rv = await getJson<any>(s, key); if (!rv) continue;
    const last = (rv.call_sids as string[]).at(-1);
    const meta = last ? await getJson<CallMeta>(s, `calls/${last}.json`) : null;
    const rec = rv.record ?? {};
    const dur = meta?.duration ? `${Math.floor(meta.duration / 60)}:${String(meta.duration % 60).padStart(2, "0")}` : "–";
    const link = await reviewLink(req, env, rv.id);
    rows.push({ at: rv.created_at, html: `<li><a href="${h(link)}"><b>${h(rv.customer_name)}</b> <span class="m">${h(rv.customer)}</span></a>` +
      `<div class="m">${h(String(rv.created_at).slice(0, 16).replace("T", " "))} UTC · call ${rv.call_sids.length} · ${dur} · ` +
      `${rv.passed ? '<span class="ok">passed</span>' : '<span class="bad">needs review</span>'} · ${(rec.requirements ?? []).length} req · ` +
      `${(rec.open_questions ?? []).length} questions${rv.approved_at ? " · approved" : ""}</div>` +
      (rv.build?.url ? `<div class="m">Build: <a class="u" href="${h(rv.build.url)}">PR #${h(rv.build.number)}</a> <span>${h(rv.build.branch)}</span></div>` : "") + `</li>` });
  }
  rows.sort((a, b) => b.at.localeCompare(a.at));
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Calls</title><style>
:root{color-scheme:light dark;--bg:#fff;--fg:#1b1b1b;--mut:#666;--line:#ddd}
@media (prefers-color-scheme:dark){:root{--bg:#141414;--fg:#eee;--mut:#aaa;--line:#333}}
body{background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,sans-serif;max-width:720px;margin:0 auto;padding:16px}
ul{list-style:none;padding:0}li{border-top:1px solid var(--line);padding:10px 0}a{color:inherit;text-decoration:none}
.m{color:var(--mut);font-size:14px}.ok{color:#2a7a2a}.bad{color:#b3261e}.b{font-weight:600}a.u{text-decoration:underline}
.call{display:flex;gap:8px}.call input{flex:1;min-width:0;font-size:18px;padding:10px}.call button{font-size:18px;padding:10px 18px}</style></head><body>
<h1>Calls</h1>${banner}${env.TWILIO_NUMBER && env.OWNER_PHONE ? `<form method="post" action="/calls?sig=${h(sig)}" class="call">
<input name="to" type="tel" inputmode="tel" autocomplete="off" placeholder="Number to call, e.g. 919 555 0123" required maxlength="30">
<button>Call</button></form><p class="m">Your phone rings first; answer it and the customer is dialled. The call is recorded with a notice.</p>` : ""}${rows.length ? `<ul>${rows.map((r) => r.html).join("")}</ul>` : "<p>No calls yet.</p>"}</body></html>`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex",
    "referrer-policy": "no-referrer", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'" } });
}

// ---------- notify ----------
/** ntfy push. Anonymous publishing is rate-limited per source IP, which Workers share: send NTFY_TOKEN (a free ntfy account). */
async function push(env: Env, body: string, headers: Record<string, string>): Promise<{ sent: string; status?: number; detail?: string }> {
  const h = { ...headers, ...(env.NTFY_TOKEN ? { authorization: `Bearer ${env.NTFY_TOKEN}` } : {}) };
  // ntfy.sh limits shared Worker egress IPs even with a token; a retry often leaves from another IP.
  let r = await fetch(env.NTFY_URL!, { method: "POST", body, headers: h });
  for (let i = 0; i < 4 && !r.ok && (r.status === 429 || r.status >= 500); i++) {
    await new Promise((ok) => setTimeout(ok, 500 * (i + 1)));
    r = await fetch(env.NTFY_URL!, { method: "POST", body, headers: h });
  }
  return r.ok ? { sent: "ntfy" } : { sent: "failed", status: r.status, detail: (await r.text()).slice(0, 200) };
}
/** POST /v1/calls/notify {review_id}: email (MAILER binding) with link + questions; else ntfy with the link only. */
export async function notify(req: Request, env: Env, b: any): Promise<unknown> {
  const s = store(env);
  const id = b?.review_id;
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) throw new CallsError(400, "review_id required");
  const rv = await getJson<any>(s, `reviews/${id}.json`);
  if (!rv) throw new CallsError(404, "unknown review");
  const link = await reviewLink(req, env, id);
  const status = rv.passed ? "passed the checks" : `NEEDS REVIEW (${rv.failures.length} check failure(s))`;
  const subject = `Call to spec: ${rv.customer_name} (${rv.customer}) ${rv.passed ? "ready to review" : "needs review"}`;
  if (env.MAILER && env.NOTIFY_EMAIL_TO && env.NOTIFY_EMAIL_FROM) {
    await env.MAILER.send({ to: env.NOTIFY_EMAIL_TO, from: env.NOTIFY_EMAIL_FROM, subject,
      text: `The spec ${status}.\n\nReview and approve (link valid ${REVIEW_DAYS} days):\n${link}\n\n` +
        `Draft follow-up email with the open questions:\n\n${rv.questions_md ?? "(no draft: the record failed the schema)"}\n` });
    return { sent: "email" };
  }
  if (env.NTFY_URL) {  // A push channel is less private than email: send the link only, never call content.
    return push(env, `New spec ${status}. Review: ${link}`, { title: "call-to-spec", click: link });
  }
  return { sent: "none" };
}

/** POST /v1/calls/alert {message}: tell the owner a step failed (orchestrator catch paths). Keep call content out of it. */
export async function alert(env: Env, b: any): Promise<unknown> {
  const msg = typeof b?.message === "string" ? b.message.slice(0, 500) : "";
  if (!msg.trim()) throw new CallsError(400, "message required");
  if (env.MAILER && env.NOTIFY_EMAIL_TO && env.NOTIFY_EMAIL_FROM) {
    await env.MAILER.send({ to: env.NOTIFY_EMAIL_TO, from: env.NOTIFY_EMAIL_FROM, subject: "call-to-spec: a step failed", text: msg });
    return { sent: "email" };
  }
  if (env.NTFY_URL) {
    return push(env, msg, { title: "call-to-spec: a step failed", priority: "high" });
  }
  return { sent: "none" };
}

// ---------- review page ----------
const h = (s: unknown) => String(s ?? "").replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" })[c]!);

function markQuotes(line: string, quotes: string[]): string {
  // Escape first, then wrap each quote that occurs in this line (case-insensitive).
  let out = h(line);
  for (const q of quotes) {
    const eq = h(q.trim()); if (eq.length < 8) continue;
    const i = out.toLowerCase().indexOf(eq.toLowerCase());
    if (i >= 0) out = out.slice(0, i) + "<mark>" + out.slice(i, i + eq.length) + "</mark>" + out.slice(i + eq.length);
  }
  return out;
}

export async function reviewPage(req: Request, env: Env, id: string, onApproved?: (id: string) => void): Promise<Response> {
  const url = new URL(req.url);
  await checkReviewLink(env, url, id);
  const s = store(env);
  const rv = await getJson<any>(s, `reviews/${id}.json`);
  if (!rv) throw new CallsError(404, "unknown review");
  if (req.method === "POST") {
    if (!rv.approved_at) { rv.approved_at = new Date().toISOString(); await putJson(s, `reviews/${id}.json`, rv); onApproved?.(id); }
    return Response.redirect(url.toString(), 303);
  }
  const rec = rv.record ?? {};
  const quotesBy = new Map<number, string[]>();
  for (const r of [...(rec.requirements ?? []), ...(rec.constraints ?? [])]) {
    const n = Number(r?.source?.call_number ?? 1);
    quotesBy.set(n, [...(quotesBy.get(n) ?? []), String(r?.source?.quote ?? "")]);
  }
  const transcripts: string[] = [];
  for (const [i, sid] of (rv.call_sids as string[]).entries()) {
    const t = (await s.text(`transcripts/${sid}.txt`)) ?? "";
    transcripts.push(`<details${i === rv.call_sids.length - 1 ? " open" : ""}><summary>Call ${i + 1}</summary><div class="t">` +
      t.split("\n").filter((l) => l && !l.startsWith("#")).map((l) => `<p>${markQuotes(l, quotesBy.get(i + 1) ?? [])}</p>`).join("") + "</div></details>");
  }
  const reqs = (rec.requirements ?? []).map((r: any) =>
    `<tr><td>${h(r.id)}</td><td>${h(r.priority)}</td><td>${h(r.statement)}<div class="q">“${h(r.source?.quote)}” (call ${h(r.source?.call_number)})</div></td></tr>`).join("");
  const qs = (rec.open_questions ?? []).map((q: any) => `<li>${h(q.question)} <span class="m">${h(q.why_it_matters)}</span></li>`).join("");
  const fails = rv.failures?.length ? `<p class="bad">Checks failed:</p><ul>${rv.failures.map((f: string) => `<li>${h(f)}</li>`).join("")}</ul>` : `<p class="ok">All checks passed.</p>`;
  const built = rv.build?.url ? ` Build: <a href="${h(rv.build.url)}">pull request #${h(rv.build.number)}</a>.` : rv.approved_at && rv.build_error ? ` <span class="bad">Build kick-off failed: ${h(rv.build_error)}</span>` : "";
  const approve = rv.approved_at ? `<p class="ok">Approved ${h(rv.approved_at)}.${built}</p>`
    : `<form method="post"><button>Approve spec</button></form>`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Review: ${h(rv.customer_name)}</title><style>
:root{color-scheme:light dark;--bg:#fff;--fg:#1b1b1b;--mut:#666;--mark:#ffe58a;--line:#ddd}
@media (prefers-color-scheme:dark){:root{--bg:#141414;--fg:#eee;--mut:#aaa;--mark:#6b5a00;--line:#333}}
body{background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,sans-serif;max-width:860px;margin:0 auto;padding:16px}
table{border-collapse:collapse;width:100%}td{border-top:1px solid var(--line);padding:6px;vertical-align:top}
.q,.m{color:var(--mut);font-size:14px}mark{background:var(--mark);color:inherit}.t p{margin:4px 0}
.ok{color:#2a7a2a}.bad{color:#b3261e}button{font-size:16px;padding:8px 16px}pre{white-space:pre-wrap}</style></head><body>
<h1>${h(rv.customer_name)} <small class="m">${h(rv.customer)}</small></h1>
<p>${h(rec.summary)}</p>${fails}${approve}
<h2>Requirements</h2><table>${reqs}</table>
<h2>Open questions</h2><ol>${qs}</ol>
<h2>Draft follow-up</h2><pre>${h(rv.questions_md)}</pre>
<h2>Transcripts</h2>${transcripts.join("")}
</body></html>`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex",
    "referrer-policy": "no-referrer", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'" } });
}
