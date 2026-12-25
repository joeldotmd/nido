# Performance

## Purpose

Avoid unnecessary work across the full Nido path, then measure before claiming improvement.

## Performance Is Cross-Layer

Trace:

```text
UI/CLI
→ transport
→ Core
→ filesystem/persistence/cache/index
→ external provider
→ background work
```

Do not optimize one layer while ignoring the actual bottleneck.

## Nido-Specific Risks

Watch for:

- scanning entire large Nests repeatedly
- reparsing unchanged Markdown
- re-embedding unchanged content
- duplicate connector/provider calls
- rebuilding full indexes for local changes
- unbounded repository traversal
- huge context payloads
- unnecessary client-side state/bundle size
- background jobs with unbounded backlogs

## Incremental Work

Prefer incremental/rebuildable indexing and sync when correctness permits.

Do not add a cache/index without an invalidation/rebuild contract.

## Filesystem and Repository Traversal

Recursive traversal must have more than a depth guard. Wide trees can be huge while still shallow.

For human/agent tree surfaces:

- bound both depth and emitted entry count;
- stop filesystem work when the global entry budget is reached;
- stream results when the caller can consume them incrementally;
- prune nested repository roots unless the caller explicitly targets them;
- respect Git ignore state for repo-aware traversal instead of scanning ignored dependency/build trees;
- take repo ignore state once per traversal where practical instead of spawning Git work for every directory;
- report truncation/pruning instead of silently dropping output.

Measure against real repos before changing default budgets. Keep explicit overrides available when users deliberately need a deeper/wider view.

## Retrieval

Use exact/progressive retrieval before expensive semantic expansion when possible.

Do not stuff the maximum available context into every agent call.

## Measurement

Performance claims need evidence matching the concern:

- latency
- file count/scanned bytes
- index/rebuild time
- provider requests
- memory
- bundle size
- job throughput/backlog
- retrieval result size

## Budgets

Introduce blocking numeric budgets only after measuring a stable baseline.

Do not create flaky CI thresholds from guesses.

## Principle

Do less unnecessary work, preserve correctness, and measure the real bottleneck.
