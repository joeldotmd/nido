# Background Jobs

## Purpose

Background work is repeatable, bounded, observable, and safe under overlap/interruption.

## Current State

The background monitor in `apps/daemon` is the only background job today. Its rules are under "Background monitor" below.

Do not assume a general queue/scheduler implementation exists for sync, stewardship, connectors, or arbitrary background jobs until those systems are implemented.

These rules apply to the background monitor and define the target for future sync, indexing, maintenance, stewardship, and connector jobs.

## Background monitor

People read "background monitor". Code, commands and the commit scope keep `daemon` (`apps/daemon`, `nido daemon`, `nido-daemon`).

Its not-installed message is an exception: see `cli-output.md` ("Basic rules").

Current State:

- It's a trigger, not an authority. A watcher event only says something changed in a folder. Core's catalog refresh compares disk with the index and the ID records and decides what happened. Don't put identity or catalog rules in `apps/daemon` or the `nido daemon` commands.
- Don't count on it being up. Lists, search and lookups by path stay right without it, but history, moves and the IDs of items whose ID is kept in a record catch up only when a catalog refresh runs. The "Normal CLI reads" paragraph in `cli-output.md` says when Nido refreshes without it. The API also refreshes a Nest once when a lookup by ID misses an item whose record says it's still there (`findItemById`'s `refresh`).
- Don't delete or rebuild the catalog index to fix a problem. It's derived, but it holds the file system object keys moves are matched by, so losing it loses moves of items whose ID is kept in a record.
- Write the catalog index and history only through Core's `commitCatalogState`. Never edit or rewrite history: it's only appended.
- Core decides which trash items have expired (`purgeExpiredTrash`). The monitor waits for a turn outside the Nest's queue so long changes don't delay catalog refreshes. Keep expiry rules out of `apps/daemon`.
- Keep it quiet: it never asks or notifies about an outside change. Problems print on `nido catalog refresh`, a command you run on purpose.
- Never watch or record inside `.nido` or `.git`. A `.git` entry itself is still recorded. This is about the monitor's watcher; the API's change stream (`watchNestChanges`) may read the names in `.nido/trash`, read-only.
- It writes its status at its start and then every 5s, the heartbeat. A monitor whose heartbeat is older than 20s, or whose process is gone, reads as not responding, and Nido treats that as stopped. Core's `readDaemonState` decides the state; don't judge `status.json` anywhere else.
- Only Core's `nidoCopyAt` decides which copy of Nido the monitor runs from and whether that copy is installed. Don't check `.nido-installed` anywhere else.
- Ask Core's `isDaemonUpToDate` whether one Nest is caught up. Don't read its marks in `status.json` yourself.
- People read five states, from Core's `daemon-state-labels.ts`: Up to date, Catching up, Not responding, Stopped and Not installed (no status and no service).
- Keep `nido daemon stop` blocking until the monitor has stopped, and able to end a hung one. Only signal a process confirmed to be that monitor. Keep `install` reporting success only once it runs, and `uninstall` stopping it first: when that stop fails, `uninstall` changes nothing. Never delete an older Nido's `.nido/daemon/`.
- Write "stopping" first to start the 15s wait in `stopLockHolder`. Give all Nests together 10s (`FINISH_CHANGES_MS`) to record pending changes. Run this alongside the 10s wait for Chats turns so both fit. Stop immediately on a second signal.
- Use `pendingSince` to identify pending Nests. A periodic refresh or trash purge alone doesn't count. A failed startup refresh leaves the Nest pending for retry at shutdown.
- Before the final refresh, write `unfinished-changes.json` in the state folder only if changes are pending. Leave it for the next monitor if changes remain at exit. Remove it once no Nest is pending. If a refresh finishes late but before exit, remove the file only if its `at` matches this stop.
- On handover to a dev build, skip the final refresh, write no marker and release the lock immediately. The dev build waits only 5s for the lock. Whichever monitor starts next refreshes every Nest.
- Keep the monitor's own files out of the Home. Its status, heartbeat, lock, stop requests and handover records belong to one computer, and a Home may be synced to others. They live in this computer's state folder, one per Home, and only Core's `daemonStateFolder` builds its path. Never write one computer's state into `.nido/`, `.nido/daemon/` included. The only exceptions are Nest turn tickets, saved versions and word indexes. Store versions in `.nido/versioning/` (see "Core Boundary" in `data-access.md`). Keep one ticket in `.nido/catalog/changes/` for each running or waiting change that requests a turn. Each ticket identifies its computer. Ignore tickets from other computers and keep the folder's own `.gitignore` so Git ignores new tickets.
- Save versions only for Nests with `"enabled": true` in `versionHistory` (`apps/daemon/src/history-saver.ts`). Create nothing in `.nido/versioning/` while no Nest has it.
- Never let a save hold up a refresh, link updates or the trash purge, and never let a failed save stop the monitor. Saves don't run on a Nest's refresh queue. At most one whole and one limited save run at once, never two in one Nest.
- Give saves no timers of their own. The heartbeat starts what's due, on a clock that only goes forward. Tests move that clock instead of waiting.
- Only the monitor that holds `.nido/versioning/writer.lock` saves versions and writes `.nido/versioning/status/`. Never take the lock from another computer. A status file is replaced as a whole and names no files or folders, because every account can read it.
- Save the last changes at a stop within the same 10s as the final refresh. On handover to a dev build, cancel saves instead.
- Pack histories only through `apps/daemon/src/history-housekeeper.ts`, in one Nest at a time and never next to a whole save. A save, a request, a big change or a stop cancels it, so it must let go of the history lock within about a second. It never removes a version.
- Lookup files (`lookup.jsonl` and `lookup-device.jsonl`) say which files each version changed. Everything in them must come from Git, so they can be built again. A line that can't be written never fails a save. Readers never write them. The housekeeper repairs them, and a save, a request, a big change or a stop cancels that too.
- Keep word indexes in the Home's `.nido/search/<computer>/` and a `.gitignore` in `.nido/search/`. You can delete this cache at any time. The monitor rebuilds it. Never let an answer depend on it.
- Only the monitor's update process (`apps/daemon/src/word-index-process.ts`) may write word indexes. Launch it from `word-index.ts` at most once a minute. Run only one instance at a time and kill it when the monitor stops. Update indexes for repositories in the Home's `repos` folder at startup and at each 5m check. Don't watch repositories.
- Never treat the files in a Home's `.nido/daemon/` as the current monitor's state. Ask Core's `olderMonitorAt` whether an older monitor still runs.
- The handover record decides who monitors: a dev build's monitor only while the record names it, the service's monitor only while there's no record. Write the handover and paused records and the taken-over notes only through `apps/daemon/src/handover-records.ts`, and read them through Core (`readDaemonState`). A dev monitor removes only a record that names it.
- Putting the monitor back is the service's monitor's job, done from its paused process. Never make it depend on a dev build exiting cleanly, and never let a dev build that was taken over take the monitor back.
- Every command that stops the monitor stops the paused one first, then the dev monitor, through `stopDaemon`.
- Copy each Nest's `.nido` (`copyNestRecords`) before a dev monitor's first refresh whenever the installed monitor pauses for it. Skip `.nido/catalog/changes/`. The copy can fail if a ticket disappears while it's being copied. Don't copy at a takeover between dev builds.
- It keeps the Chats service running for its Home (`apps/daemon/src/chats-service.ts`): it starts it with the monitor, starts it again after a crash with a wait that doubles up to 1 minute, and stops it when it stops. It finds a running service through its lock and keeps it, so a monitor handover never starts a second one: the monitor that hands over leaves it running. `nido daemon stop` gives running turns 10 seconds (`CHATS_TURNS_WAIT_MS`), then ends the service. A service a monitor started is noted in `chats-service.json` in the monitor state folder; one started by hand is left running. The service writes its stderr to `service.log` in the Chats state folder's `service/`, not to the monitor's, so it outlives the monitor that started it. Tests that start a real monitor set `NIDO_CHATS_SERVICE=off` (`CHATS_SERVICE_ENV`) unless they test the service.

Target Direction:

- It records an outside change within about 2s after changes go quiet, and catches a missed signal within 5 minutes. These are starting targets, to adjust from measurements.
- Every Nido write, the API's included, records its own change before it returns.
- It keeps a tree of each Nest and refreshes only the folders that changed.

## Thin Entry Points

Scheduled/queue handlers should primarily:

- authenticate/validate invocation
- validate payload/version
- enforce runtime controls
- acquire idempotency/lease protection when needed
- call the owning runner
- map outcome
- record safe health state

## At-Least-Once Assumption

Design as though work can:

- run twice
- overlap
- restart
- timeout
- be redelivered

Process-local booleans are not distributed locks.

## Bounded Work

Bound:

- items
- concurrency
- provider calls
- retries
- time
- memory

Persist checkpoints when one invocation cannot safely finish all work.

## Idempotency

A retry should resume or safely do nothing, not duplicate irreversible side effects.

## User Controls

Background automation should respect pause/disable/permission policy.

Do not let a scheduler bypass a human-visible permission or destructive boundary.

## Observability

Track useful outcomes such as:

```text
success
partial
skipped
disabled
busy
retryable failure
permanent failure
checkpoint
backlog
```

## Principle

Scheduled work gets no special exemption from permissions, provider budgets, or data-safety rules.
