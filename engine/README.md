# call-to-spec (engine)

The TypeScript core of [call-to-spec](https://github.com/jcallahanp/call-to-spec): turn discovery-call transcripts into a requirements record, check every quote against the transcript with plain code, and render `SPEC.md` / `OPEN-QUESTIONS.md`. Bring your own Anthropic key.

Not published to npm yet. Use it from the repository workspace:

```sh
npm ci
npm run cli -- --help
```

```ts
import { run, check, specMd, DEFAULT_MODEL } from "call-to-spec"; // inside this repository's workspace
```

Exports: `run`, `extract`, `check`, `parseTranscript`, `norm`, `specMd`, `questionsMd`, `SCHEMA`, `PROMPT`, `VERSION`, `DEFAULT_MODEL` and the record types. Documentation: the repository's `docs/` folder. License: MIT.
