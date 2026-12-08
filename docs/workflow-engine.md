# Workflow engine

Code: `packages/workflow-engine/src/engine.ts` (pure TypeScript, unit-tested without DB/Redis).

## Data model

Nodes exchange **items** (`{ json }`) on numbered ports. Edge handles are `out-N` / `in-N`. Downstream nodes receive the concatenation of all items arriving on each input port.

## Scheduling algorithm

1. Start from the trigger node (`startNodeId`) and compute the reachable sub-graph. Graphs must be acyclic (validator rejects cycles).
2. Repeatedly pick **ready** nodes — all reachable predecessors completed.
3. Ready nodes are independent, so up to `maxParallel` (4) run concurrently (`settings.parallelBranches: false` forces sequential).
4. A node whose inputs are all empty is **skipped** — this is how IF/Switch/Filter branches are resolved. Skips propagate.
5. Disabled nodes pass input 0 through.

## Reliability

| Feature | Implementation |
|---|---|
| Node timeout | `settings.timeoutMs` (default 5 min) via `AbortController` + race |
| Retry | `retryOnFail`, `maxTries`, exponential backoff `retryBackoffMs·2^(n-1)` |
| Continue on fail | error is emitted as item data instead of failing the run |
| Execution timeout | worker aborts the run after `executionTimeoutMs` (default 15 min) |
| Cancellation | Redis flag checked between node batches; queued/waiting runs cancel immediately |
| Crash recovery | state checkpointed after every node; BullMQ re-delivers stalled jobs; the worker resumes from the checkpoint instead of re-running completed nodes |
| Persistent waits | Wait node returns `{ wait: { until } }`; engine stores `state.waiting`, worker marks `WAITING` and schedules `resume-<id>-<seq>` (deterministic id) |
| External resume | Wait "resume URL" mode → signed URL `/api/executions/:id/resume?token=` (HMAC); timeout job fails the run if never resumed |
| Duplicate protection | deterministic job ids; schedule ticks guarded by Redis `SET NX` per minute |

## Expressions

`{{ ... }}` uses a hand-written tokenizer + Pratt parser + interpreter (`expression.ts`). No `eval`/`Function`.

- Scope: `$json`, `$item`, `$itemIndex`, `$input.all()/first()/last()`, `$items`, `$node["Name"].json|items|outputs`, `$workflow`, `$execution`, `$vars`, `$trigger`, `$now`, `$today`.
- Operators: arithmetic, comparison, `&& || ?? !`, ternary, `?.`, array/object literals.
- Helpers: `upper lower trim capitalize replace split truncate urlEncode base64Encode/Decode toNumber toString toBoolean json parseJson isEmpty ifEmpty coalesce typeOf round floor ceil abs min max random length first last sum avg unique pluck compact flatten keys values get now formatDate toISO timestamp addMinutes addHours addDays diffDays`.
- Whitelisted methods only (e.g. `.split()`, `.join()`, `.toFixed()`); `__proto__`/`constructor`/`prototype` blocked; only own properties of plain objects; 10 000-step budget; string-size caps.

A string that is exactly one expression keeps its type (`{{ $json.total }}` → number); otherwise results are concatenated.

## Versions

Executions reference `WorkflowVersion` rows, which are never mutated. Saving the draft never affects production; publishing creates version N+1 and, if the workflow is active, re-registers triggers atomically.
