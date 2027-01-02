# Filesystem Safety

## Purpose

The user's filesystem is not a scratch space. Inspect first, preview consequential changes, and never
silently destroy or adopt user data.

## Path Safety

Before filesystem mutation:

- normalize paths
- anchor them to the intended root
- reject traversal/escape
- inspect existing path type
- handle symlinks explicitly
- avoid trusting string-prefix checks alone
- re-inspect when state may have changed between review and execution

## Desired State Over Blind Operations

For multi-file operations, prefer a reviewable desired-state/plan model before mutation.

Execution decides how to reach that state safely.

## Existing Content

Classify existing state.

Do not silently overwrite mismatched files.

Safe resolution may include:

- keep existing
- replace after explicit confirmation
- rename/backup existing
- choose another destination

The available choices must come from authoritative policy.

## User-Owned Repositories

Never move/rename/delete user repositories or unrelated folders merely to satisfy Nido organization.

Nido never writes in `.nido` or a `.git` on the user's behalf. One exception: when the user uploads a folder and chooses Replace for a folder with the same name, the old folder moves whole to the Nest's trash, any `.git` or `.nido` inside included, and can be restored from there. Merge never replaces a folder: it replaces only same-name files (and symlinks), and an uploaded file that meets a folder is left out and reported as not landed. So Merge never touches a `.git` or `.nido`.

Repository references and physical repository location are separate concerns.

## Taking turns in a Nest

**Current State**

The API uses Core's turns for saves, uploads, moves, and other whole-Nest changes. The background monitor takes one turn per expired trash entry it deletes and no others. MCP requests a Core turn for changes in a Nest, including its repositories. It waits up to 30s to start and makes no change if the wait expires. For changes that need exclusive access to a Nest, the separate process running `apps/mcp/src/change-program.ts` takes the turn. Repositories outside Nests need no turn. CLI commands that change files in a Nest request a Core turn through `turnsIn` in `apps/cli/src/nest-turn.ts`. Each turn can wait up to 30s. If the wait expires, that step never starts. Earlier deletions by `trash empty` still count. If Core can't write a turn ticket, the command runs without one.

In the API, keep the entire removal of a trash entry in one exclusive turn. When emptying the trash, take one turn per entry, never one for the whole trash, so saves can run between removals.

If paths can change while you wait, pass `takeNestTurn` or `withNestTurn` a function that returns the current turn and never throws. Use the paths Core grants for the whole change. Check the paths again before starting.

Never wait in the API's queue while holding the turn you just received. If a local task blocks you or the paths changed, release the turn, wait until nothing local blocks you, then ask Core again. The new request takes a new place in Core's queue.

If moves keep interrupting a read, use `hold` to reserve a place in the API's in-memory queue for the final attempt. Reads never write tickets or wait for other programs.

If the Nest lookup fails, use the API's in-memory queue. Otherwise, fall back only if Core rejects the request with `NestTurnError` before the task starts. Once the task starts, propagate any error without retrying the change.

A failed ticket or lock write doesn't always end the wait. If Core can still see a live change blocking an existing ticket, let Core keep waiting. In the API's queue, skip changes still waiting in Core to avoid a deadlock.

Use Core's `withNestTurn` around the whole action, never in a helper another action calls. Only programs that ask for a turn on the same computer coordinate with each other. Use `takeNestTurn` when holding a turn for another process and release it in `finally`.

Inside a `withNestTurn` or `withNestTurns` callback, requesting another turn throws unless an upload is placing files inside its receiving folder. Use `withNestTurns` for changes across Nests. Pass Nests to the API's `NestQueue.runInBoth` in the same order, sorted by real path, to avoid deadlocks.

Take the turn first, then the transfer or trash entry lock, the item ID lock, the catalog lock, and the file lock. Never ask for a turn while holding any of those locks.

Only the background monitor may call `withHistoryLock`. Never take a history lock while holding a Nest turn or another lock.

Never take a turn away from a live process, even if it hangs. Once the process exits, the next change waiting on its ticket removes it. Core sets no time limit and prints no waiting message. Pass an `AbortSignal` to cancel the wait. Cancellation rejects the request with the signal's reason.

## Atomicity and Recovery

Use atomic/recoverable patterns where feasible:

- write temp + atomic rename
- numbered backups
- transaction/checkpoint metadata
- idempotent retries
- preconditions/revisions

A crash halfway through must not silently corrupt the user's source of truth.

An upload notes each temp item in `.nido/transactions/uploads/<id>.jsonl` before making it, and removes the journal when it ends. A Replace moves the old item to the Nest's trash before the new one takes its place; when the new one can't, the old one comes back from the trash, and if that fails too it stays there, restorable. When the API starts, it sweeps the journals left behind. Journals from before Replace used the trash also note old items a Replace moved aside: such an item goes back to its place when that place is empty and the new item never took it; one that can't go back is kept, hidden, and never removed. Once a journal is more than a day old, its other temp items are removed: items still arriving, and old items whose new item did take their place. It removes only Nido temp names, which listings hide, never anything a person can see, and logs what it did.

## Symlinks

Treat symlinks as a security/data-loss boundary.

Do not follow a symlink outside an authorized root during mutation unless that behavior is explicitly intended and verified.

A read from a trash entry (`trashedReadRoot`) is rooted at that entry's `item/` folder, so it can't leave it, and never follows a symlink.

## Permissions

Check writability/ownership as close to mutation as practical.

Do not weaken OS permissions as a convenience workaround.

## Deletes

Deletion is a distinct destructive action.

Prefer reversible/archive/trash behavior when product semantics allow it.

Permanent deletion needs explicit authority and should not be smuggled into cleanup.

What an upload's Replace replaces, and the files Merge replaces, move to the Nest's trash with Core's `moveToTrash`, where they can be restored; the user's choice for that name is the authority. When one can't move to trash, it stays where it is and that uploaded item doesn't land; the failed item carries the trash's sentence.

When an upload adds or replaces at least one item, write `.nido/audit/uploads/<id>.json`. Record who requested the upload, when it ran, how many files it saved, and what it added. For each replaced item, include its path, kind, size or item count, and trash entry. If the record write fails, a plain upload still succeeds without undo. Fail the upload if it replaced an item or added one through Merge.

Items past their time in the trash are deleted for good by retention. The authority is the "Time in trash" setting the person chose; with "Never" nothing is deleted. Core's `purgeExpiredTrash` decides what has expired from each entry's `trashedAt`, and ends each one's audit record with `expired`, never keeping the content.

A move or copy onto a name that's taken is refused (`target-exists`) unless the call chooses, or the Duplicate names setting (`files.duplicateNames`) is `keep-both` or `replace`: a call that doesn't choose follows it, as an upload and a restore do (Core's `ifNameTaken`). A move that stays in its folder is a rename and never follows it. Keep both gives what arrives the first free "name (2)", as upload does; Replace moves the item there to trash, so it can be restored, only once everything else about the transfer has been checked again. If the transfer is then blocked, or rolled back, the item comes back from the trash; when it can't, because something took its place, the result names it as still in the trash. Replace is refused when the item it would send to trash holds the source.

Delete and emptying the trash also delete for good. Core refuses them (`not-confirmed`) unless the call passes `confirmed: true`, before reading anything. `nido delete` and `nido trash empty` ask in a terminal and have no `--yes`; the Web app asks in a dialog, with Cancel focused. Emptying the trash deletes only the entries its question counted (`entryIds`, from `describeEmptyTrash` or the list on screen), so an item trashed while the question is open stays. What's kept is the fact only, never the content: a trash entry's end in `.nido/audit/trash/<id>.json`, and an item deleted from the Nest in `.nido/audit/deletes/<id>.json` (path, kind, size or item count, when, and who asked).

## Tests

Real filesystem tests should cover applicable cases such as:

- wrong path type
- existing file mismatch
- symlink escape
- backup collision
- interrupted execution
- rename behavior
- stale precondition

## Principle

Paths are untrusted state. User files are authoritative data. Mutate only with clear scope and recovery.
