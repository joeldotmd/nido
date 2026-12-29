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

Current State: Core's `undoChange` undoes one change by its ID, the ID of its record: a transfer (`.nido/audit/transfers/`, `nido.transfer-audit.v4`), a move to trash (`.nido/audit/trash/`), a restore (`.nido/audit/restores/`), an upload that added or replaced at least one item (`.nido/audit/uploads/`, `nido.upload-audit.v2`), an undo (`.nido/audit/undos/`), or a change to a page's title and saved folder name (`.nido/audit/retitles/`, `nido.retitle-audit.v1`). Save both values before moving the folder. If the folder moves, store the title change's ID in the move's `retitleId`. Undo restores the previous title and saved name before moving the folder back. If the folder stayed in place, undo the title change by its own ID. Each kind knows its undo (`CHANGE_UNDO`): the opposite action, run through the same Core checks. A move or a rename goes back, links updated again; a copy goes to the trash; a trashed item is restored and a restored one goes back to the trash, each with what its Replace moved to trash; an upload sends everything it added to the trash (its record lists them all: by Merge, as a new name or under a free name), and for each item its Replace or Merge replaced, sends the new item to the trash and restores the old one. Each record keeps how the change left things, as paths and hashes only: the snapshot digest of what it left (`scanTransferSnapshot`, a sha256 over each entry's path and each file's sha256). A move also records the SHA-256 hashes of files outside the moved item whose links it updated. If Nido can't read a file, it records a null hash for that file and keeps the other hashes. Refuse the undo before changing anything if any hash is missing. An undo is refused, changing nothing, when any of these differs now, when the record has no digest (an item holding a symlink can't be scanned), or when something it would restore has left the trash. A transfer finished by `nido recover` is refused too, and offers no undo: the transaction doesn't keep what its Replace moved to trash, so only a transfer that finished in one run records it. An undo's own moves never replace anything, so undoing an undo redoes it even when recovery finished one of its moves. A taken place is refused, never kept beside or replaced. An undo plans its actions first and keeps them, with each step done, in `.nido/transactions/undos/<id>.json` while it runs; `recoverUndo` (`nido recover <id>`) finishes one that stopped partway, first finishing a move it ran that stopped. Before each move, Core saves the move ID in the undo journal so recovery can find the move if the process stops. Done, it writes its own record, listing the changes its steps made, so undoing it redoes the change. A delete can't be undone, nor can a move from outside every Nest, or one between Nests when either had no ID; a record from before undo (`nido.transfer-audit.v2`, `nido.upload-audit.v1`) is refused. Until history can restore a move exactly, the opposite move leaves a link it rewrote in the rewritten form that still reaches its item.

Current State: Moves, copies, permanent deletes, and undos save the process identity in `runner` when they start. Clear `runner` when the change finishes or fails. For a rename, keep it on each title record (`.nido/audit/retitles/`) until the entire rename ends. When a move, copy, or restore replaces an item, keep it on the trash record until the operation ends. Check `isChangeRunning` before recovery. Records without `runner` count as stopped. `recoverUndo` refuses to resume an undo that's still running or that another recovery is finishing (`.nido/transactions/undos/<id>.recovering`).

For a move between Nests, write `.nido/audit/transfers/<id>.json` in the source Nest before moving any files. If the write fails, stop the move. Use the same move ID in both Nests. In each record, save both Nest-relative paths and the other Nest's ID and name as they were when the move started. If you can't read the other Nest's `nest.json`, set its ID and name to null. The source record uses `nido.transfer-source-audit.v1`, so `undoChange` can't mistake it for a local move.

Undo a move between Nests from either one. Find the other Nest by its ID in the Home's Nest list, never by a saved path, and check that its own `nest.json` has that ID. Refuse, changing nothing, when it can't be found. Check and plan by the target Nest's record, which has the digests. Each action and step names its Nest by ID. Keep the journal only in the Nest where the undo was started, and recover it there; write the same undo record in both. One lock per change, `.nido/transactions/undos/<change ID>.lock` in whichever of the two real folders sorts first, makes a second undo wait and then find the change already undone.

Recovery uses current real state plus durable operation metadata, not stale assumptions.

## Privacy

Audit records can contain sensitive metadata.

Record enough to prove/diagnose the action without copying private content unnecessarily.

## Principle

Make consequential automation safe to interrupt, explain, and recover.
