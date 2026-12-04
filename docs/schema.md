# Schema: the requirements record

The record is defined by the JSON Schema in [`schema/requirements.schema.json`](../schema/requirements.schema.json) (draft 2020-12, version `"2"`). The model's output is constrained to this schema, and the checks validate it again before anything else.

Every object has `additionalProperties: false` and every listed field is required. Empty lists are allowed.

A complete example: [`samples/runs/larkspur-1/requirements.json`](../samples/runs/larkspur-1/requirements.json).

## Top level

| Field | Type | Meaning |
|---|---|---|
| `schema_version` | string, always `"2"` | Format version. |
| `call` | object | Which calls this record covers and who was on them. |
| `summary` | string | At most three sentences: the business problem, the outcome wanted, why now. |
| `requirements` | array of requirement | What the system shall do. |
| `constraints` | array of constraint | Limits on the solution: budget, deadline, required technology, policy. |
| `assumptions` | array of assumption | Things the record takes as true without a quote, with the risk if wrong. |
| `open_questions` | array of question | What still has to be asked. Becomes `OPEN-QUESTIONS.md`. |
| `conflicts` | array of conflict | Places where the calls contradict themselves or each other. |
| `topic_coverage` | object | For each of ten required topics: covered, partial or missing. |

## `call`

| Field | Type | Meaning |
|---|---|---|
| `customer` | string | Customer (company) name. |
| `date` | string | Date of the latest call, as stated in the transcript header, e.g. `2026-12-02`. |
| `participants` | array of `{name, role, side}` | Everyone on the calls. `side` is `customer` or `vendor`. |
| `call_number` | integer | Number of the latest call merged in (1 for a single call). |
| `calls_merged` | array of integers | Every call this record covers, e.g. `[1, 2]`. The checks require a transcript for each. |

## `source` (used by requirements, constraints and conflicts)

The evidence for a statement. This is what the checks verify.

| Field | Type | Meaning |
|---|---|---|
| `quote` | string | Words copied from one transcript line, never paraphrased. The check: after normalizing (lower case, punctuation removed) it must be at least 8 characters long and appear on the cited speaker's line at the cited timestamp. The prompt asks the model for one sentence or less and at least 4 words. |
| `speaker` | string | Who said it, as written on the transcript line (compared ignoring case and punctuation). |
| `timestamp` | string | The timestamp of that line exactly as written in the transcript, e.g. `00:04:12`. |
| `call_number` | integer | Which call the quote is from (1 = first call). |

## Requirement

| Field | Type | Meaning |
|---|---|---|
| `id` | string | `R-<CODE>-<n>`, code from the topic (table below), numbered in order of first mention, e.g. `R-SYS-1`. Stable across merges. |
| `type` | `functional` \| `non_functional` | What the system does vs. how well (speed, security, availability). |
| `topic` | enum | One of `systems`, `data`, `volume`, `latency_sla`, `auth_security`, `error_handling`, `compliance`, `users_workflow`, `reporting`, `other`. |
| `statement` | string | EARS form: "When <trigger>, the system shall <response>." or "The system shall <response>." |
| `priority` | `must` \| `should` \| `could` \| `wont` | MoSCoW priority. A `must` needs at least one acceptance criterion (checked). |
| `acceptance_criteria` | array of strings | Testable Given/When/Then lines with the number or observable fact the customer gave. |
| `source` | source | The quote this requirement comes from. |
| `status` | `agreed` \| `tentative` | `agreed` = the customer stated or confirmed it. `tentative` = mentioned (often a vendor suggestion) but not confirmed. |

Topic codes in requirement IDs:

| Topic | Code |
|---|---|
| systems | SYS |
| data | DAT |
| volume | VOL |
| latency_sla | SLA |
| auth_security | SEC |
| error_handling | ERR |
| compliance | CMP |
| users_workflow | USR |
| reporting | RPT |
| other | OTH |

## Constraint

| Field | Type | Meaning |
|---|---|---|
| `id` | string | `C-<n>`. |
| `category` | enum | `budget`, `timeline`, `technology`, `compliance`, `organizational`, `other`. |
| `statement` | string | The constraint in plain words. |
| `source` | source | The quote it comes from. |

## Assumption

| Field | Type | Meaning |
|---|---|---|
| `id` | string | `A-<n>`. |
| `statement` | string | What is assumed, e.g. which year "March first" means. |
| `risk_if_wrong` | string | What goes wrong if the assumption is false. |

Assumptions have no source on purpose: they are what the transcript does *not* say. Review them.

## Open question

| Field | Type | Meaning |
|---|---|---|
| `id` | string | `Q-<n>`. |
| `question` | string | The question to send to the customer. |
| `why_it_matters` | string | Why the build needs the answer. |
| `topic` | string | Usually one of the ten coverage topics. A topic that is not `covered` must have at least one question with that topic (checked). |

## Conflict

| Field | Type | Meaning |
|---|---|---|
| `description` | string | What contradicts what, and which position the record uses (normally the latest). |
| `sources` | array of source | Both (or all) quotes. Each is checked like any other quote. |

## `topic_coverage`

An object with exactly these ten keys. Each value is `{status, requirement_ids, note}`.

| Key | What a complete answer covers |
|---|---|
| `systems` | Which systems are involved and which direction data flows. |
| `data` | Which records and fields, how items are matched. |
| `volume` | How many, normal and peak. |
| `latency_sla` | How fast, how available. |
| `auth_security` | How each system is authenticated, who holds credentials. |
| `error_handling` | What happens on failure: retries, alerts, who is told. |
| `compliance` | Legal, privacy and retention rules. |
| `budget` | Money available and who approves it. |
| `timeline` | Deadlines and why. |
| `success_criteria` | How the customer will judge success, with numbers. |

| Field | Type | Meaning |
|---|---|---|
| `status` | `covered` \| `partial` \| `missing` | How well the calls answered this topic. |
| `requirement_ids` | array of strings | Requirements that address the topic. Each must exist (checked). |
| `note` | string | What is known and what is missing. |

## Changing the schema

The schema, the prompt, the checks (TypeScript and Python) and the renderer depend on each other. A change to the schema is a breaking change for anyone storing records: bump `schema_version`, update `prompts/extract.md`, both check implementations, both renderers, the fixtures and the parity data, and note it in `CHANGELOG.md`. See [CONTRIBUTING.md](../CONTRIBUTING.md).
