// Calls in order: extract call 1, merge each later call; each step = extract -> check -> one retry with failures.
// `merge` (optional) picks a different model for the merge steps (calls 2+), e.g. a small model extracts, Claude merges.
import { check } from "./checks.js";
import { extract, type ExtractOptions, type ProviderConfig } from "./extract.js";
import type { RecordV2, Transcripts } from "./types.js";

export interface StepLog { call: number; attempt: number; seconds: number; failures: string[] }
export interface RunResult { record: RecordV2 | null; passed: boolean; failures: string[]; log: StepLog[] }
export type RunOptions = Omit<ExtractOptions, "feedback" | "previous" | "callNumber"> & { merge?: ProviderConfig };

export async function run(calls: string[], o: RunOptions, onStep?: (s: StepLog) => void): Promise<RunResult> {
  const ts: Transcripts = {}; const log: StepLog[] = [];
  let record: RecordV2 | null = null; let fails: string[] = [];
  const { merge, ...first } = o;
  for (let n = 1; n <= calls.length; n++) {
    ts[n] = calls[n - 1];
    const cfg = n > 1 && merge ? merge : first;
    let feedback: string | undefined; const previous = record;
    for (const attempt of [1, 2]) {
      const t0 = Date.now();
      record = await extract(ts[n], { ...cfg, feedback, previous, callNumber: n });
      fails = check(record, ts);
      const s = { call: n, attempt, seconds: Math.round((Date.now() - t0) / 100) / 10, failures: fails };
      log.push(s); onStep?.(s);
      if (!fails.length) break;
      feedback = fails.map((f) => `- ${f}`).join("\n");
    }
    if (fails.length) break;
  }
  return { record, passed: !fails.length, failures: fails, log };
}
