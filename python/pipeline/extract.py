"""Transcript -> requirements record (dict), via Claude structured outputs.

Backends:
  api  - Anthropic Messages API with your own ANTHROPIC_API_KEY (the default).
  cli  - uses a local Claude Code install (`claude -p --json-schema`); only with an explicit --backend cli.
"""
import json
import os
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]  # repository root
SCHEMA = json.loads((ROOT / "schema/requirements.schema.json").read_text())
PROMPT = (ROOT / "prompts/extract.md").read_text()
DEFAULT_MODEL = "claude-opus-5-5"  # same as DEFAULT_MODEL in engine/src/extract.ts (tested)
MODEL = os.environ.get("CTS_MODEL") or DEFAULT_MODEL
CLI_MODEL = os.environ.get("CTS_CLI_MODEL", "opus")


def model_for(backend: str) -> str:
    """The model the backend really uses, for checks.json."""
    return f"claude-code:{CLI_MODEL}" if backend == "cli" else MODEL


def api_schema() -> dict:
    s = {k: v for k, v in SCHEMA.items() if k not in ("$schema", "title")}
    return s


def user_message(transcript: str, feedback: str | None, previous: dict | None = None, call_number: int = 1) -> str:
    msg = ""
    if previous:
        msg += f"<previous_record>\n{json.dumps(previous, indent=1)}\n</previous_record>\n\n"
    msg += f"<transcript call_number=\"{call_number}\">\n{transcript}\n</transcript>\n\n"
    msg += "Return the updated record covering all calls (MERGE MODE)." if previous else "Produce the requirements record."
    if feedback:
        msg += f"\n\nYour previous record failed these checks. Fix them:\n{feedback}"
    return msg


def extract_api(transcript: str, feedback: str | None = None, previous: dict | None = None, call_number: int = 1,
                model: str | None = None) -> dict:
    import anthropic

    client = anthropic.Anthropic()
    with client.messages.stream(
        model=model or MODEL,
        max_tokens=64000,
        system=PROMPT,
        thinking={"type": "adaptive"},
        output_config={"effort": "high", "format": {"type": "json_schema", "schema": api_schema()}},
        messages=[{"role": "user", "content": user_message(transcript, feedback, previous, call_number)}],
    ) as stream:
        msg = stream.get_final_message()
    if msg.stop_reason == "refusal":
        category = getattr(getattr(msg, "stop_details", None), "category", None)
        raise RuntimeError("model refused the request" + (f" (category: {category})" if category else ""))
    if msg.stop_reason == "max_tokens":
        raise RuntimeError("output truncated (max_tokens)")
    text = next((b.text for b in msg.content if b.type == "text"), None)
    if text is None:
        raise RuntimeError(f"model returned no text block (stop_reason: {msg.stop_reason})")
    return json.loads(text)


def extract_cli(transcript: str, feedback: str | None = None, previous: dict | None = None, call_number: int = 1,
                model: str | None = None) -> dict:
    prompt = PROMPT + "\n\n" + user_message(transcript, feedback, previous, call_number)
    with tempfile.TemporaryDirectory() as cwd:  # run outside any project so no local settings apply
        r = _run_claude(prompt, cwd, model or CLI_MODEL)
    if r.returncode != 0:
        raise RuntimeError(f"claude -p failed: {r.stderr[-2000:]}")
    out = json.loads(r.stdout)
    if out.get("is_error"):
        raise RuntimeError(f"claude -p error: {str(out.get('result'))[:500]}")
    data = out.get("structured_output") or out.get("result")
    return json.loads(data) if isinstance(data, str) else data


def _run_claude(prompt: str, cwd: str, model: str):
    return subprocess.run(
        ["claude", "-p", "--model", model, "--output-format", "json",
         "--json-schema", json.dumps(api_schema()), "--tools", "",
         "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}', "--disable-slash-commands", "--setting-sources", ""],
        input=prompt, capture_output=True, text=True, timeout=900, cwd=cwd,
    )


def extract(transcript: str, feedback: str | None = None, backend: str = "api",
            previous: dict | None = None, call_number: int = 1, model: str | None = None) -> dict:
    if backend not in ("api", "cli"):
        raise ValueError(f"unknown backend {backend!r}: use api or cli")
    return (extract_api if backend == "api" else extract_cli)(transcript, feedback, previous, call_number, model)
