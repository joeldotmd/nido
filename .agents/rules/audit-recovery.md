# Audit, Recovery, and Reversibility

## Purpose

Consequential Nido mutations should be attributable, inspectable, and recoverable in proportion to their risk.

## Audit vs Logs

Audit records answer:

```text
who/what changed what
when
under which authority
with which outcome
```

Operational logs answer debugging/health questions.

Do not rely on disposable console logs as the only audit trail for important mutations.

## Consequential Operations

Examples:

- setup/materialization
- destructive file changes
- repo moves/migrations
- sync conflict resolution
- permission changes
- connector configuration changes
- schema migration
- broad automated organization
- rollback/recovery itself

## Recovery Design

Before a multi-step mutation, decide:

- what can be retried safely
- what state proves progress
- how interrupted work resumes
- how identities remain stable
- what content needs backup
- when manual resolution is required

Do not build a universal event-sourcing system when a small transaction/checkpoint is enough.

## Preconditions

Use revision/precondition checks where stale state can make a reviewed operation unsafe.

Re-inspect real state before consequential execution.

## Reversibility

Prefer reversible changes when practical.

Rollback must not overwrite newer user changes blindly.

Current State: Core's `undoChange` undoes one change by its ID, the ID of its record: a transfer (`.nido/audit/transfers/`, `nido.transfer-audit.v4`), a move to trash (`.nido/audit/trash/`), a restore (`.nido/audit/restores/`), an upload that put anything in place (`.nido/audit/uploads/`, `nido.upload-audit.v2`), an undo (`.nido/audit/undos/`), or a change to a page's title and saved folder name (`.nido/audit/retitles/`, `nido.retitle-audit.v1`). Save both values before moving the folder. If the folder moves, store the title change's ID in the move's `retitleId`. Undo restores the previous title and saved name before moving the folder back. If the folder stayed in place, undo the title change by its own ID. Each kind knows its undo (`CHANGE_UNDO`): the opposite action, run through the same Core checks. A move or a rename goes back, links updated again; a copy goes to the trash; a trashed item is restored and a restored one goes back to the trash, each with what its Replace moved to trash; an upload sends everything it added to the trash (its record lists them all: by Merge, as a new name or under a free name), and for each item its Replace or Merge replaced, sends the new item to the trash and restores the old one. Each record keeps how the change left things, as paths and hashes only: the snapshot digest of what it left (`scanTransferSnapshot`, a sha256 over each entry's path and each file's sha256). A move also records the SHA-256 hashes of files outside the moved item whose links it updated. If Nido can't read a file, it records a null hash for that file and keeps the other hashes. Refuse the undo before changing anything if any hash is missing. An undo is refused, changing nothing, when any of these differs now, when the record has no digest (an item holding a symlink can't be scanned), or when something it would restore has left the trash. A transfer finished by `nido recover` is refused too, and offers no undo: the transaction doesn't keep what its Replace moved to trash, so only a transfer that finished in one run records it. An undo's own moves never replace anything, so undoing an undo redoes it even when recovery finished one of its moves. A taken place is refused, never kept beside or replaced. An undo plans its actions first and keeps them, with each step done, in `.nido/transactions/undos/<id>.json` while it runs; `recoverUndo` (`nido recover <id>`) finishes one that stopped partway, first finishing a move it ran that stopped. Before each move, Core saves the move ID in the undo journal so recovery can find the move if the process stops. Done, it writes its own record, listing the changes its steps made, so undoing it redoes the change. A delete can't be undone, nor can a move from another Nest or from outside one; a record from before undo (`nido.transfer-audit.v2`, `nido.upload-audit.v1`) is refused. Until history can restore a move exactly, the opposite move leaves a link it rewrote in the rewritten form that still reaches its item.

Current State: a move, a copy, a permanent delete and an undo save the process running them as `runner` in their record, transaction or journal when they start, and clear it when they end, also after an error. A rename's title change (`.nido/audit/retitles/`) and the trash record of a Replace by a move, a copy or a restore keep `runner` until the whole change ends. `isChangeRunning` says whether that process still runs the change; a record without `runner` counts as stopped. `recoverUndo` refuses an undo that's still running. A move between two Nests also writes a record in the source Nest, `.nido/audit/transfers/<id>.json` with the same ID and its own schema, `nido.transfer-source-audit.v1`; if it can't be written, the move doesn't start. Both records name the other Nest by its ID and keep both paths. `undoChange` doesn't find the source Nest's record.

Recovery uses current real state plus durable operation metadata, not stale assumptions.

## Privacy

Audit records can contain sensitive metadata.

Record enough to prove/diagnose the action without copying private content unnecessarily.

## Principle

Make consequential automation safe to interrupt, explain, and recover.
