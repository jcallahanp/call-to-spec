export interface Source { quote: string; speaker: string; timestamp: string; call_number: number }
export interface Requirement { id: string; type: string; topic: string; statement: string; priority: "must" | "should" | "could" | "wont";
  acceptance_criteria: string[]; source: Source; status: string }
export interface Coverage { status: "covered" | "partial" | "missing"; requirement_ids: string[]; note: string }
export interface RecordV2 {
  schema_version: string;
  call: { customer: string; date: string; call_number: number; calls_merged: number[];
    participants: { name: string; role: string; side: string }[] };
  summary: string; requirements: Requirement[];
  constraints: { id: string; category: string; statement: string; source: Source }[];
  assumptions: { id: string; statement: string; risk_if_wrong: string }[];
  open_questions: { id: string; question: string; why_it_matters: string; topic: string }[];
  conflicts: { description: string; sources: Source[] }[];
  topic_coverage: Record<string, Coverage>;
}
export type Transcripts = Record<number, string>;
