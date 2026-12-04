# FAQ

### Do I need an API key to try it?

No. `npm test`, `npm run cli -- check ...`, `npm run cli -- render ...` and "Run a sample" in the web app all work without a key and cost nothing. You need your own Anthropic API key only to extract a record from a new transcript.

### What does a run cost?

You pay Anthropic directly. With the default model (`claude-opus-5-5`, $4 / $20 per million input / output tokens) a single call costs roughly $0.10-$0.50. A retry after a failed check repeats the call; a merge also sends the previous record. This is an estimate; your Anthropic console shows actual usage. Set a spend limit on the key you use.

### Can I use a different model?

Yes: `--model <id>` or `CTS_MODEL=<id>` on the CLI, `"model"` in the API request body, or the Model box in the web app. The model must support adaptive thinking and structured outputs (JSON schema in `output_config.format`). Cheaper models may fail the checks more often; the checks will tell you.

### Can I use OpenAI, a local model, or another provider?

Not out of the box. Extraction lives in one file, `engine/src/extract.ts` (and `python/pipeline/extract.py`). Replace that function with one that returns a record matching the schema and everything else (checks, retry, merge, rendering) works unchanged.

### Does it transcribe audio?

No. Give it a transcript with timestamps. Most meeting tools export one.

### My transcript has no timestamps.

The timestamp check will fail every source. Add timestamps (even approximate ones, one per line, `[mm:ss] Name: text`), or change the check if you accept the weaker guarantee.

### The run exited with code 2. What now?

The checks still failed after one retry. Files are written anyway. Open `checks.json` to see what failed: usually a quote the model paraphrased or a topic without a question. Fix the record by hand and confirm with `npm run cli -- check ...`, or run again.

### Is my data sent anywhere?

Transcripts go to Anthropic, with your key, to extract the record. The CLI writes results to your disk. The web app keeps everything in the browser tab. The API keeps nothing after the response. See [SECURITY.md](../SECURITY.md).

### Is it secure?

There are no security guarantees. The code avoids storing or logging keys, but it has not been audited, and your deployment is your responsibility. See [SECURITY.md](../SECURITY.md).

### Why is there a Python version and a TypeScript version?

Python was the first implementation. TypeScript runs everywhere this tool needs to run (Node, browsers, Cloudflare Workers). The Python version stays as a reference, and tests require both to produce identical check results and identical Markdown.

### Why "EARS" and "MoSCoW"?

EARS ("When <trigger>, the system shall <response>") makes statements testable and uniform. MoSCoW (must/should/could/won't) is the priority vocabulary most customers already use. Both are conventions, not dependencies; change `prompts/extract.md` if you prefer others.

### Are the sample companies real?

No. Larkspur Home Goods and Bramble Health Clinics, and everyone on those calls, are fictional. The calls were written to exercise the pipeline: a corrected number, a vendor suggestion the customer declined, missing budget, a follow-up call that changes earlier answers.

### Why does the same call give slightly different results each run?

The extraction is done by a language model. The checks guarantee the form (quotes, IDs, coverage), not identical wording. In testing, repeated runs on the same call produced the same set of requirements, with differences mostly in wording and in how many open questions were asked.

### Can I use it for something other than integration projects?

Yes, with changes. The ten required topics and the requirement topic codes are in `schema/requirements.schema.json` and `prompts/extract.md`, and the ID patterns are in the checks. See [schema.md](schema.md#changing-the-schema).
