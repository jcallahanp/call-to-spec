import { DEFAULT_MODEL, check, questionsMd, run, specMd, type RecordV2 } from "call-to-spec";

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;
// Every value that goes into innerHTML passes through esc(), including numbers and enum values from the record.
const esc = (v: unknown) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const schemaFailures = (r: unknown) => check(r as RecordV2, {}).filter((f) => f.startsWith("schema:"));
const motion = () => (matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth") as ScrollBehavior;
const ACRONYMS = new Set(["sla", "api", "edi", "sku", "sso", "id", "ui", "pii", "erp", "crm", "hipaa", "csv"]);
const topic = (s: string) => s.split(/[_\s]+/).filter(Boolean).map((w) => ACRONYMS.has(w.toLowerCase()) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)).join(" ");
const title = (s: string) => s.replace(/_/g, "-").replace(/(^|[\s-])([a-z])/g, (_m, p: string, c: string) => p + c.toUpperCase());

$<HTMLInputElement>("#model").value = DEFAULT_MODEL;

interface View { record: RecordV2; transcripts: string[]; attempts: { call: number; attempt: number; seconds: number; failures: string[] }[]; passed: boolean }
let view: View | null = null;
let tab = "reqs";
let ownRun = false;
let sel: string | null = null; // "r:<index>" or "c:<constraint id>"

// ---------- tabs (shared keyboard behaviour: arrow keys move between tabs) ----------
function tablist(selector: string, onPick: (b: HTMLButtonElement) => void) {
  const tabs = [...document.querySelectorAll<HTMLButtonElement>(selector)];
  const pick = (b: HTMLButtonElement, focus = false) => {
    tabs.forEach((x) => { const on = x === b; x.setAttribute("aria-selected", String(on)); x.tabIndex = on ? 0 : -1; });
    if (focus) b.focus();
    onPick(b);
  };
  tabs.forEach((b, i) => {
    b.onclick = () => pick(b);
    b.onkeydown = (e) => {
      const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (d) { e.preventDefault(); pick(tabs[(i + d + tabs.length) % tabs.length], true); }
    };
  });
}

// ---------- modes ----------
tablist(".tab.mode", (b) => {
  const own = b.dataset.mode === "own";
  $("#sample-pane").hidden = own;
  $("#own-pane").hidden = !own;
  // The result stays for the sample; switching to your own call hides it until a run finishes.
  if (own && !ownRun) $("#result").hidden = true;
  if (!own && view) $("#result").hidden = false;
});

// ---------- samples: the merged sample loads on page open ----------
(async () => {
  const idx: { id: string; title: string }[] = await (await fetch("/samples/index.json")).json();
  const select = $<HTMLSelectElement>("#sample");
  select.innerHTML = idx.map((s) => `<option value="${esc(s.id)}">${esc(s.title)}</option>`).join("");
  const want = new URLSearchParams(location.search).get("sample");
  select.value = want && idx.some((s) => s.id === want) ? want : idx.some((s) => s.id === "larkspur-1-2") ? "larkspur-1-2" : idx[0].id;
  await loadSample();
})();
$<HTMLSelectElement>("#sample").onchange = () => loadSample();
async function loadSample() {
  const id = $<HTMLSelectElement>("#sample").value;
  const s = await (await fetch(`/samples/${encodeURIComponent(id)}.json`)).json();
  show({ record: s.record, transcripts: s.transcripts, attempts: s.checks.attempts, passed: s.checks.passed }, false);
}

// ---------- own calls ----------
function addCall() {
  const n = $("#calls").children.length + 1;
  const d = document.createElement("div");
  d.innerHTML = `<label for="call-${n}">Call ${n} Transcript</label><textarea id="call-${n}" placeholder="[00:00:05] Name: ..."></textarea>`;
  $("#calls").appendChild(d);
}
addCall();
$("#add-call").onclick = addCall;
// Typing into a flagged field clears its flag.
$("#own-pane").addEventListener("input", (e) => (e.target as HTMLElement).removeAttribute("aria-invalid"));
$("#run").onclick = async () => {
  const calls = [...document.querySelectorAll<HTMLTextAreaElement>("#calls textarea")].map((t) => t.value.trim()).filter(Boolean);
  const apiKey = $<HTMLInputElement>("#key").value.trim();
  const model = $<HTMLInputElement>("#model").value.trim() || undefined;
  const prog = $("#progress");
  const err = $("#own-error"); const first = $<HTMLTextAreaElement>("#call-1"); const keyEl = $<HTMLInputElement>("#key");
  first.toggleAttribute("aria-invalid", !calls.length); keyEl.toggleAttribute("aria-invalid", !apiKey);
  if (!calls.length || !apiKey) {
    err.hidden = false;
    err.textContent = !calls.length && !apiKey ? "Paste a transcript in Call 1 and your API key." : !calls.length ? "Paste a transcript in Call 1." : "Paste your API key.";
    (!calls.length ? first : keyEl).focus();
    return;
  }
  err.hidden = true;
  const btn = $<HTMLButtonElement>("#run"); btn.disabled = true; prog.hidden = false;
  prog.textContent = `Running ${calls.length} call(s) with ${model ?? "the default model"}. About 1-2 minutes per call…\n`;
  try {
    const res = await run(calls, { apiKey, model, browser: true }, (s) => {
      prog.textContent += `call ${s.call}, attempt ${s.attempt}: ${s.failures.length ? s.failures.length + " check(s) failed, retrying with the failures" : "all checks passed"} (${s.seconds}s)\n`;
    });
    if (!res.record) throw new Error("no record returned");
    ownRun = true;
    show({ record: res.record, transcripts: calls, attempts: res.log, passed: res.passed }, true);
    prog.textContent += res.passed ? "Done." : "Flagged for human review: checks still fail after one retry (see Checks).";
  } catch (e: any) {
    prog.textContent += `Error: ${e?.message ?? e}`;
  } finally { btn.disabled = false; }
};

// ---------- result ----------
function show(v: View, scroll: boolean) {
  const schema = schemaFailures(v.record);
  if (schema.length) {
    // Never render a record that does not match the schema: show why instead.
    view = null; $("#result").hidden = true;
    const prog = $("#progress"); prog.hidden = false;
    prog.textContent += `\nThe record does not match the schema, so it is not shown:\n${schema.map((f) => "- " + f).join("\n")}\n`;
    return;
  }
  view = v; $("#result").hidden = false;
  const r = v.record;
  const must = r.requirements.filter((q) => q.priority === "must").length;
  const stat = (b: unknown, s: string) => `<span class="sum"><b>${esc(b)}</b> ${esc(s)}</span>`;
  $("#stats").innerHTML =
    `<span class="sum sum--name"><b>${esc(r.call.customer)}</b> <span class="muted">${r.call.calls_merged.length > 1 ? esc(r.call.calls_merged.length) + " calls merged" : "1 call"}</span></span>` +
    stat(r.requirements.length, `requirements (${must} must)`) +
    stat(r.open_questions.length, "open questions") +
    stat(r.conflicts.length, "conflicts") +
    (v.passed ? `<span class="badge">All Checks Passed</span>` : `<span class="badge badge--tested">Needs Review</span>`);
  sel = r.requirements.length ? "r:0" : r.constraints.length ? `c:${r.constraints[0].id}` : null;
  renderTranscripts(); renderTab();
  if (sel) select(sel);
  if (scroll) $("#result").scrollIntoView({ behavior: motion() });
}

tablist(".tab.spec-tab", (b) => { tab = b.dataset.tab!; $("#tab-body").setAttribute("aria-labelledby", b.id); renderTab(); });

const pill = (p: string) => `<span class="pill${p === "must" ? " pill--must" : ""}">${esc(title(p))}</span>`;
const ref = (call: unknown, ts: unknown) => `<span class="mono">call ${esc(call)} · ${esc(ts)}</span>`;

function renderTab() {
  if (!view) return; const r = view.record; const body = $("#tab-body");
  $(".legend").hidden = tab !== "reqs";
  body.scrollTop = 0;
  if (tab === "reqs") {
    body.innerHTML = r.requirements.map((q, i) => `
      <div class="req" tabindex="0" data-k="r:${i}">
        <div class="req__meta"><span class="req__id">${esc(q.id)}</span>${pill(q.priority)}<span>${esc(title(q.type))}</span><span>${esc(title(q.status))}</span>${ref(q.source.call_number, q.source.timestamp)}</div>
        <p class="req__text">${esc(q.statement)}</p>
        <ul class="req__ac">${q.acceptance_criteria.map((a) => `<li>${esc(a)}</li>`).join("")}</ul>
        <p class="req__quote">“${esc(q.source.quote)}” · ${esc(q.source.speaker)}</p>
      </div>`).join("") +
      `<h3 class="sub">Constraints</h3>` + r.constraints.map((c) => `<div class="req" tabindex="0" data-k="c:${esc(c.id)}">
        <div class="req__meta"><span class="req__id">${esc(c.id)}</span><span>${esc(title(c.category))}</span>${ref(c.source.call_number, c.source.timestamp)}</div>
        <p class="req__text">${esc(c.statement)}</p><p class="req__quote">“${esc(c.source.quote)}”</p></div>`).join("");
    body.querySelectorAll<HTMLElement>(".req").forEach((el) => {
      el.onclick = () => select(el.dataset.k!, true);
      el.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); select(el.dataset.k!, true); } };
    });
    markSelected();
  } else if (tab === "questions") {
    body.innerHTML = `<p class="hint">Gaps to close with the customer before the build starts.</p><ol class="list">` +
      r.open_questions.map((q) => `<li><b>${esc(q.question)}</b><br><span class="hint">${esc(topic(q.topic))} · ${esc(q.why_it_matters)}</span></li>`).join("") + "</ol>";
  } else if (tab === "conflicts") {
    body.innerHTML = r.conflicts.length ? `<ol class="list">` + r.conflicts.map((c) => `<li>${esc(c.description)}<br>` +
      c.sources.map((s) => `<span class="hint">${ref(s.call_number, s.timestamp)} ${esc(s.speaker)}: “${esc(s.quote)}”</span>`).join("<br>") + "</li>").join("") + "</ol>"
      : `<p class="hint">No contradictions found.</p>`;
  } else if (tab === "checks") {
    body.innerHTML = `<p class="hint">Every quote matches the cited speaker's line at the cited time. Must-haves have acceptance criteria. Every gap has a question.</p><ol class="list">` +
      view.attempts.map((a) => `<li>Call ${esc(a.call)}, attempt ${esc(a.attempt)} (${esc(a.seconds)}s): ` +
        (a.failures.length ? `<span class="badge badge--tested">${esc(a.failures.length)} Failed</span><ul>${a.failures.map((f) => `<li class="hint">${esc(f)}</li>`).join("")}</ul>` : `<span class="badge">All Passed</span>`) + "</li>").join("") + "</ol>";
  } else {
    body.innerHTML = `<p class="hint">Same record, three formats.</p>
      <div class="row row--wrap"><button class="btn" data-dl="spec">SPEC.md</button><button class="btn" data-dl="json">requirements.json</button><button class="btn" data-dl="q">OPEN-QUESTIONS.md</button></div>`;
    body.querySelectorAll<HTMLButtonElement>("[data-dl]").forEach((b) => b.onclick = () => {
      const k = b.dataset.dl!;
      const [name, text, type] = k === "spec" ? ["SPEC.md", specMd(r), "text/markdown"] : k === "q" ? ["OPEN-QUESTIONS.md", questionsMd(r), "text/markdown"]
        : ["requirements.json", JSON.stringify(r, null, 2), "application/json"];
      const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
    });
  }
}

function markSelected() {
  document.querySelectorAll<HTMLElement>("#tab-body .req").forEach((x) => {
    if (x.dataset.k === sel) x.setAttribute("aria-current", "true"); else x.removeAttribute("aria-current");
  });
}

function select(k: string, fromUser = false) {
  if (!view) return;
  const r = view.record;
  const src = k.startsWith("r:") ? r.requirements[+k.slice(2)]?.source : r.constraints.find((c) => c.id === k.slice(2))?.source;
  if (!src) return;
  sel = k; markSelected();
  highlight(src.call_number, src.timestamp, src.quote, fromUser);
}

// Transcript lines look like "[00:01:22] Name: text"; anything else is shown as plain text.
function renderTranscripts() {
  if (!view) return;
  $("#transcripts").innerHTML = view.transcripts.map((t, i) => `<div class="call"><h3 class="call__title">Call ${i + 1}</h3>` +
    t.split("\n").filter((l) => l.trim() && !l.startsWith("#")).map((l) => {
      const ts = (l.match(/\b\d{1,2}:\d{2}(?::\d{2})?\b/) ?? [""])[0];
      const m = l.match(/^\s*\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s+([^:]{1,40}):\s?(.*)$/);
      const [who, text] = m ? [m[2], m[3]] : ["", l];
      return `<div class="line" data-call="${i + 1}" data-ts="${esc(ts)}"><span class="line__ts">${esc(ts)}</span>` +
        `<span class="line__who">${esc(who)}</span><span class="line__text">${esc(text)}</span></div>`;
    }).join("") + "</div>").join("");
}

function highlight(call: number, ts: string, quote: string, fromUser: boolean) {
  document.querySelectorAll<HTMLElement>(".line.is-hl").forEach((l) => {
    l.classList.remove("is-hl");
    const t = l.querySelector<HTMLElement>(".line__text"); if (t) t.innerHTML = esc(t.textContent ?? "");
  });
  const line = document.querySelector<HTMLElement>(`.line[data-call="${CSS.escape(String(call))}"][data-ts="${CSS.escape(String(ts))}"]`);
  if (!line) return;
  line.classList.add("is-hl");
  const t = line.querySelector<HTMLElement>(".line__text")!;
  const text = t.textContent ?? ""; const q = quote.replace(/[.!?]$/, "");
  const at = text.toLowerCase().indexOf(q.toLowerCase());
  if (at >= 0) t.innerHTML = esc(text.slice(0, at)) + "<mark>" + esc(text.slice(at, at + q.length)) + "</mark>" + esc(text.slice(at + q.length));
  // Scroll inside the transcript panel only, so loading the page or picking a requirement never jumps the page.
  // On narrow screens the transcript sits below the list, so a tap also brings the quote into view.
  if (fromUser && window.matchMedia("(max-width: 860px)").matches) { line.scrollIntoView({ behavior: motion(), block: "center" }); return; }
  const box = $("#transcripts");
  const top = line.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
  box.scrollTo({ top: Math.max(0, top - box.clientHeight / 3), behavior: fromUser ? motion() : "auto" });
}
