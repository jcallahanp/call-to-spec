import { DEFAULT_MODEL, check, questionsMd, run, specMd, type RecordV2 } from "call-to-spec";

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;
// Every value that goes into innerHTML passes through esc(), including numbers and enum values from the record.
const esc = (v: unknown) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const schemaFailures = (r: unknown) => check(r as RecordV2, {}).filter((f) => f.startsWith("schema:"));

$<HTMLInputElement>("#model").value = DEFAULT_MODEL;

interface View { record: RecordV2; transcripts: string[]; attempts: { call: number; attempt: number; seconds: number; failures: string[] }[]; passed: boolean }
let view: View | null = null;
let tab = "reqs";

// ---------- modes ----------
document.querySelectorAll<HTMLButtonElement>(".seg").forEach((b) => b.onclick = () => {
  document.querySelectorAll(".seg").forEach((x) => x.classList.toggle("on", x === b));
  $("#sample-pane").hidden = b.dataset.mode !== "sample";
  $("#own-pane").hidden = b.dataset.mode !== "own";
});

// ---------- samples ----------
(async () => {
  const idx: { id: string; title: string }[] = await (await fetch("samples/index.json")).json();
  $<HTMLSelectElement>("#sample").innerHTML = idx.map((s) => `<option value="${esc(s.id)}">${esc(s.title)}</option>`).join("");
  const want = new URLSearchParams(location.search).get("sample");
  if (want) { $<HTMLSelectElement>("#sample").value = want; loadSample(); }
})();
$("#load-sample").onclick = loadSample;
async function loadSample() {
  const id = $<HTMLSelectElement>("#sample").value;
  const s = await (await fetch(`samples/${encodeURIComponent(id)}.json`)).json();
  show({ record: s.record, transcripts: s.transcripts, attempts: s.checks.attempts, passed: s.checks.passed });
}

// ---------- own calls ----------
function addCall() {
  const n = $("#calls").children.length + 1;
  const d = document.createElement("div");
  d.innerHTML = `<label>Call ${n} transcript</label><textarea placeholder="[00:00:05] Name: ..."></textarea>`;
  $("#calls").appendChild(d);
}
addCall();
$("#add-call").onclick = addCall;
$("#run").onclick = async () => {
  const calls = [...document.querySelectorAll<HTMLTextAreaElement>("#calls textarea")].map((t) => t.value.trim()).filter(Boolean);
  const apiKey = $<HTMLInputElement>("#key").value.trim();
  const model = $<HTMLInputElement>("#model").value.trim() || undefined;
  const prog = $("#progress");
  if (!calls.length || !apiKey) { prog.hidden = false; prog.textContent = "Paste at least one transcript and your API key."; return; }
  const btn = $<HTMLButtonElement>("#run"); btn.disabled = true; prog.hidden = false;
  prog.textContent = `Running ${calls.length} call(s) with ${model ?? "the default model"}. About 1-2 minutes per call…\n`;
  try {
    const res = await run(calls, { apiKey, model, browser: true }, (s) => {
      prog.textContent += `call ${s.call}, attempt ${s.attempt}: ${s.failures.length ? s.failures.length + " check(s) failed, retrying with the failures" : "all checks passed"} (${s.seconds}s)\n`;
    });
    if (!res.record) throw new Error("no record returned");
    show({ record: res.record, transcripts: calls, attempts: res.log, passed: res.passed });
    prog.textContent += res.passed ? "Done." : "Flagged for human review: checks still fail after one retry (see Checks).";
  } catch (e: any) {
    prog.textContent += `Error: ${e?.message ?? e}`;
  } finally { btn.disabled = false; }
};

// ---------- result ----------
function show(v: View) {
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
  const stat = (b: unknown, s: string, cls = "") => `<div class="stat ${cls}"><b>${esc(b)}</b><span>${esc(s)}</span></div>`;
  $("#stats").innerHTML =
    stat(r.call.customer, `calls ${r.call.calls_merged.join(", ")}`) +
    stat(r.requirements.length, `requirements (${must} must)`) +
    stat(r.open_questions.length, "open questions") +
    stat(r.conflicts.length, "conflicts") +
    stat(v.passed ? "passed" : "review", "code checks", v.passed ? "ok" : "bad");
  renderTranscripts(); renderTab();
  $("#result").scrollIntoView({ behavior: "smooth" });
}

document.querySelectorAll<HTMLButtonElement>(".tab").forEach((b) => b.onclick = () => {
  tab = b.dataset.tab!; document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("on", x === b)); renderTab();
});

function renderTab() {
  if (!view) return; const r = view.record; const body = $("#tab-body");
  if (tab === "reqs") {
    body.innerHTML = r.requirements.map((q, i) => `
      <div class="req" data-i="${i}">
        <div class="meta"><span class="id">${esc(q.id)}</span><span class="pill p-${esc(q.priority)}">${esc(q.priority)}</span>
          <span>${esc(q.type.replace("_", "-"))}</span><span>${esc(q.status)}</span><span>call ${esc(q.source.call_number)} · ${esc(q.source.timestamp)}</span></div>
        <div>${esc(q.statement)}</div>
        <ul>${q.acceptance_criteria.map((a) => `<li>${esc(a)}</li>`).join("")}</ul>
        <div class="quote">“${esc(q.source.quote)}” · ${esc(q.source.speaker)}</div>
      </div>`).join("") +
      `<h2 style="margin-top:14px">Constraints</h2>` + r.constraints.map((c) => `<div class="req" data-c="${esc(c.id)}">
        <div class="meta"><span class="id">${esc(c.id)}</span><span>${esc(c.category)}</span><span>call ${esc(c.source.call_number)} · ${esc(c.source.timestamp)}</span></div>
        <div>${esc(c.statement)}</div><div class="quote">“${esc(c.source.quote)}”</div></div>`).join("");
    body.querySelectorAll<HTMLElement>(".req").forEach((el) => el.onclick = () => {
      body.querySelectorAll(".req").forEach((x) => x.classList.toggle("sel", x === el));
      const src = el.dataset.i !== undefined ? r.requirements[+el.dataset.i].source : r.constraints.find((c) => c.id === el.dataset.c)!.source;
      highlight(src.call_number, src.timestamp, src.quote);
    });
  } else if (tab === "questions") {
    body.innerHTML = `<p class="hint">Gaps found by the topic-coverage check. These go to the customer before the build starts.</p><ol class="list">` +
      r.open_questions.map((q) => `<li><b>${esc(q.question)}</b><br><span class="hint">${esc(q.topic)} · ${esc(q.why_it_matters)}</span></li>`).join("") + "</ol>";
  } else if (tab === "conflicts") {
    body.innerHTML = r.conflicts.length ? `<ol class="list">` + r.conflicts.map((c) => `<li>${esc(c.description)}<br>` +
      c.sources.map((s) => `<span class="hint">call ${esc(s.call_number)} ${esc(s.timestamp)} ${esc(s.speaker)}: “${esc(s.quote)}”</span>`).join("<br>") + "</li>").join("") + "</ol>"
      : `<p class="hint">No contradictions found.</p>`;
  } else if (tab === "checks") {
    body.innerHTML = `<p class="hint">Run by code after every model answer: schema, every quote word-for-word (case and punctuation ignored) on the cited speaker's line at the cited timestamp, IDs, must-haves have acceptance criteria, every gap has a question. One retry with the failures, then human review.</p><ol class="list">` +
      view.attempts.map((a) => `<li>Call ${esc(a.call)}, attempt ${esc(a.attempt)} (${esc(a.seconds)}s): ` +
        (a.failures.length ? `<span class="bad">${esc(a.failures.length)} failed</span><ul>${a.failures.map((f) => `<li class="hint">${esc(f)}</li>`).join("")}</ul>` : `<span class="ok">all passed</span>`) + "</li>").join("") + "</ol>";
  } else {
    body.innerHTML = `<p class="hint">Same record, three formats. SPEC.md is what the build agent works from.</p>
      <div class="row" style="flex-wrap:wrap"><button data-dl="spec">SPEC.md</button><button data-dl="json">requirements.json</button><button data-dl="q">OPEN-QUESTIONS.md</button></div>`;
    body.querySelectorAll<HTMLButtonElement>("[data-dl]").forEach((b) => b.onclick = () => {
      const k = b.dataset.dl!;
      const [name, text, type] = k === "spec" ? ["SPEC.md", specMd(r), "text/markdown"] : k === "q" ? ["OPEN-QUESTIONS.md", questionsMd(r), "text/markdown"]
        : ["requirements.json", JSON.stringify(r, null, 2), "application/json"];
      const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
    });
  }
}

function renderTranscripts() {
  if (!view) return;
  $("#transcripts").innerHTML = view.transcripts.map((t, i) => `<div class="call"><h3>Call ${i + 1}</h3>` +
    t.split("\n").filter((l) => l.trim() && !l.startsWith("#")).map((l) => {
      const ts = (l.match(/\b\d{1,2}:\d{2}(?::\d{2})?\b/) ?? [""])[0];
      return `<div class="line" data-call="${i + 1}" data-ts="${esc(ts)}">${esc(l)}</div>`;
    }).join("") + "</div>").join("");
}

function highlight(call: number, ts: string, quote: string) {
  document.querySelectorAll(".line.hit").forEach((l) => { l.classList.remove("hit"); l.innerHTML = esc(l.textContent ?? ""); });
  const line = document.querySelector<HTMLElement>(`.line[data-call="${CSS.escape(String(call))}"][data-ts="${CSS.escape(String(ts))}"]`);
  if (!line) return;
  line.classList.add("hit");
  const text = line.textContent ?? ""; const at = text.toLowerCase().indexOf(quote.toLowerCase().replace(/[.!?]$/, ""));
  if (at >= 0) { const end = at + quote.replace(/[.!?]$/, "").length;
    line.innerHTML = esc(text.slice(0, at)) + "<mark>" + esc(text.slice(at, end)) + "</mark>" + esc(text.slice(end)); }
  line.scrollIntoView({ behavior: "smooth", block: "center" });
}
