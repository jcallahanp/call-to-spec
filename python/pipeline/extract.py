"""Transcript -> requirements record (dict), via Claude structured outputs.

Backends:
  api  - Anthropic Messages API (needs ANTHROPIC_API_KEY). Uses your own key.
  cli  - local `claude -p --json-schema` (Max login). For development without an API key.
"""
import json
import os
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]  # repository root
SCHEMA = json.loads((ROOT / "schema/requirements.schema.json").read_text())
PROMPT = (ROOT / "prompts/extract.md").read_text()
MODEL = os.environ.get("CTS_MODEL", "claude-opus-5-5")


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


def extract_api(transcript: str, feedback: str | None = None, previous: dict | None = None, call_number: int = 1) -> dict:
    import anthropic

    client = anthropic.Anthropic()
    with client.messages.stream(
        model=MODEL,
        max_tokens=64000,
        system=PROMPT,
        thinking={"type": "adaptive"},
        output_config={"effort": "high", "format": {"type": "json_schema", "schema": api_schema()}},
        messages=[{"role": "user", "content": user_message(transcript, feedback, previous, call_number)}],
    ) as stream:
        msg = stream.get_final_message()
    if msg.stop_reason == "refusal":
        raise RuntimeError(f"model refused: {msg.stop_details}")
    if msg.stop_reason == "max_tokens":
        raise RuntimeError("output truncated (max_tokens)")
    text = next(b.text for b in msg.content if b.type == "text")
    return json.loads(text)


def extract_cli(transcript: str, feedback: str | None = None, previous: dict | None = None, call_number: int = 1) -> dict:
    prompt = PROMPT + "\n\n" + user_message(transcript, feedback, previous, call_number)
    r = subprocess.run(
        ["claude", "-p", "--model", os.environ.get("CTS_CLI_MODEL", "opus"), "--output-format", "json",
         "--json-schema", json.dumps(api_schema()), "--tools", "",
         "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}', "--disable-slash-commands", "--setting-sources", ""],
        input=prompt, capture_output=True, text=True, timeout=900, cwd="/tmp",
    )
    if r.returncode != 0:
        raise RuntimeError(f"claude -p failed: {r.stderr[-2000:]}")
    out = json.loads(r.stdout)
    if out.get("is_error"):
        raise RuntimeError(f"claude -p error: {str(out.get('result'))[:500]}")
    data = out.get("structured_output") or out.get("result")
    return json.loads(data) if isinstance(data, str) else data


def extract(transcript: str, feedback: str | None = None, backend: str | None = None,
            previous: dict | None = None, call_number: int = 1) -> dict:
    backend = backend or os.environ.get("CTS_BACKEND") or ("api" if os.environ.get("ANTHROPIC_API_KEY") else "cli")
    return (extract_api if backend == "api" else extract_cli)(transcript, feedback, previous, call_number)
