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

Keep `principal` as `local-owner`. Every sender acts for the Home's owner, and older versions reject other values during undo or restore. Read only missing or malformed senders as `null`. Keep every field of a sender even if this version doesn't recognize its kind. Preserve the original `sender` during transfer or undo recovery. Undo steps started by `nido recover` have no sender. Steps started by the API during recovery use the request's sender. For moves requested over MCP, pass `{ kind: "connection", id, name }` as the sender to `apps/mcp/src/change-program.ts`. The move can continue after the app closes. On restore or deletion, set `endedSender` on the trash record and leave `sender` unchanged. On a synced Nest, older versions that don't recognize `sender` drop it when they restore or delete an item from the trash.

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

Current State: Core's `undoChange` undoes one change by its ID, the ID of its record: a transfer (`.nido/audit/transfers/`, `nido.transfer-audit.v4`), a move to trash (`.nido/audit/trash/`), a restore (`.nido/audit/restores/`), an upload that added or replaced at least one item (`.nido/audit/uploads/`, `nido.upload-audit.v2`), an undo (`.nido/audit/undos/`), a change to a page's title and saved folder name (`.nido/audit/retitles/`, `nido.retitle-audit.v1`), or a block move (`.nido/audit/block-moves/`, `nido.block-move-audit.v1`). Save both values before moving the folder. If the folder moves, store the title change's ID in the move's `retitleId`. Undo restores the previous title and saved name before moving the folder back. If the folder stayed in place, undo the title change by its own ID. Each kind knows its undo (`CHANGE_UNDO`): the opposite action, run through the same Core checks. A move or a rename goes back, links updated again; a copy goes to the trash; a trashed item is restored and a restored one goes back to the trash, each with what its Replace moved to trash; an upload sends everything it added to the trash (its record lists them all: by Merge, as a new name or under a free name), and for each item its Replace or Merge replaced, sends the new item to the trash and restores the old one. Undo restores the blocks to the source page first. If the blocks can't be restored, nothing changes. Core then removes the blocks from the destination, moves unchanged pages created by the move to trash, and restores links in other pages. If a destination was edited, Core preserves those edits. The `kept` list identifies destinations where Core couldn't remove the copy or move a new page to trash. If an undo stopped and the source page was edited before recovery, the blocks may not be back. The step then says `unconfirmed`, and Core leaves the destination, its new pages, and links to them alone. A block move that was undone already, or whose blocks are back or gone from the other page, is refused. The record of a block move has paths and hashes only. The text of its changed pages, before and after, is in `.nido/undo/block-moves/<id>.json`: ignored by Git, outside `.nido/audit/`, and readable only by the owner. It's deleted after 7 days, by the background monitor and whenever another is written, unless an unfinished undo needs it. After that, the undo is refused. Before permanently deleting a page, `forgetDeletedPages` replaces the saved text for each affected block move with the page's recorded path. This also applies to pages inside deleted folders and pages deleted from the trash, including expired entries. If a stopped undo still needs that text, Core first tries to finish it, unless the blocks would go back to a page being deleted: then the other page keeps them. The text is cleared and the page deleted in every case. Undo then reports that the saved text was cleared. Moving a page to the trash leaves its undo text intact. Each record keeps how the change left things, as paths and hashes only: the snapshot digest of what it left (`scanTransferSnapshot`, a sha256 over each entry's path and each file's sha256). A move also records the SHA-256 hashes of files outside the moved item whose links it updated. If Nido can't read a file, it records a null hash for that file and keeps the other hashes. Refuse the undo before changing anything if any hash is missing. An undo is refused, changing nothing, when any of these differs now, when the record has no digest (an item holding a symlink can't be scanned), or when something it would restore has left the trash. A transfer finished by `nido recover` is refused too, and offers no undo: the transaction doesn't keep what its Replace moved to trash, so only a transfer that finished in one run records it. An undo's own moves never replace anything, so undoing an undo redoes it even when recovery finished one of its moves. A taken place is refused, never kept beside or replaced. Core saves the undo's planned actions in `.nido/transactions/undos/<id>.json` before the first step and records each completed step there. To finish a stopped undo, use `nido recover <id>` or `POST /v1/nests/:nestId/undos/:id/recover`. Both call `recoverUndo`, which finishes or rolls back any pending move first. Before each move, Core saves the move ID in the undo journal so recovery can find the move if the process stops. Done, it writes its own record, listing the changes its steps made, so undoing it redoes the change. Refuse permanent deletes, moves from outside all Nests, and moves between Nests if either Nest lacked an ID. Also refuse records that predate undo (`nido.transfer-audit.v2`, `nido.upload-audit.v1`). Until history can restore a move exactly, the opposite move leaves a link it rewrote in the rewritten form that still reaches its item.

Current State: Moves, copies, permanent deletes, and undos save the process identity in `runner` when they start. Clear `runner` when the change finishes or fails. For a rename, keep it on each title record (`.nido/audit/retitles/`) until the entire rename ends. When a move, copy, or restore replaces an item, keep it on the trash record until the operation ends. Check `isChangeRunning` before recovery. Records without `runner` count as stopped. Don't resume a running undo. Use `.nido/transactions/undos/<id>.recovering` to keep two recoveries from finishing the same undo.

For a move between Nests, write `.nido/audit/transfers/<id>.json` in the source Nest before moving any files. If the write fails, stop the move. Use the same move ID and `sender` in both Nests. In each record, save both Nest-relative paths and the other Nest's ID and name as they were when the move started. If you can't read the other Nest's `nest.json`, set its ID and name to null. Use `nido.transfer-source-audit.v1` for the source record so `undoChange` can distinguish it from a local move.

Allow undo from either Nest. Look up the other Nest by ID in the Home's Nest list. Never use a saved path. If the folder is missing or its `nest.json` doesn't confirm the ID, stop before changing anything. Use the target Nest's record to check the digests and plan the undo. Include the relevant Nest IDs in each action and step.

Keep the undo journal in the Nest where the undo started and recover it there. Write the same undo record in both Nests. Put `.nido/transactions/undos/<change ID>.lock` in the Nest whose real path sorts first. Use the original change ID so undos and redos from either Nest wait for each other.

While holding the lock, read the undo journals in every Nest involved before planning the undo. Refuse the undo if an undo or redo of the same change is unfinished. Otherwise, recovery could mistake a file moved back by the second undo for a partial copy and delete it. If a journal is unreadable, block every undo involving that Nest because the journal could belong to any change. Name the journal's file in the refusal, since `nido recover` can't read it either. Deleting it loses no files: a half-finished move of that undo has its own transaction, which `nido recover` still lists. Core's error carries the undo's ID and the Nest that holds the journal, so the CLI can print the command or path to use.

When rolling back a partial move or copy during recovery, delete a destination file only if the transfer created it and the source still has a file with the same content at the corresponding path. If the source file is missing or has changed, keep the copied file, since it may be the only one left. Keep an empty folder too if the source folder is gone. Roll back the rest and end the transfer. Record the outcome as `rolled-back` with the kept files in `keptPaths`, relative to the target Nest, in both Nests' records. Don't tell anyone that nothing changed when `keptPaths` has entries. Still stop if a file at the destination was changed or doesn't belong to the item.

An undo can't move an item back onto files that recovery kept. If no step has finished, end the undo as refused, name the kept files, and restore the title if the undo had changed it. If earlier steps have finished, keep the journal so recovery can go on once the files are out of the way.

Recovery uses current real state plus durable operation metadata, not stale assumptions.

## Privacy

Audit records can contain sensitive metadata.

Record enough to prove/diagnose the action without copying private content unnecessarily.

## Principle

Make consequential automation safe to interrupt, explain, and recover.
