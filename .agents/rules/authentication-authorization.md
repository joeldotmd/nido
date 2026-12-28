# Authentication and Authorization

## Purpose

Authentication answers who/what is acting. Authorization answers whether that principal may perform this
specific operation on this specific resource now.

Do not mix them.

## Current State

Nido's complete multi-user/authentication model is still evolving.

Do not invent current auth infrastructure that is not implemented.

The initial Web/API proving surface is owner-local and loopback-bound. That local boundary does not
authorize remote/shared users, devices, agents, or connectors; those require explicit principal/scope
authorization when those surfaces are introduced.

The API's loopback guard refuses, with 403 `forbidden-host`, any request whose `Host` isn't `localhost`, `127.0.0.1` or `[::1]`, or whose `Origin`, when present, isn't one of those. It blocks DNS rebinding and requests from other websites in the owner's browser. It isn't authentication: any local process can still call the API.

The owner widens the guard only through the `NIDO_TRUSTED_HOSTS` environment variable, read at startup: comma-separated hostnames, case-insensitive, accepted in `Host` and `Origin` with any scheme or port. A leading dot (`.example.com`) trusts that domain and its subdomains. A checkout reads it from its `.env`. An installed copy's `nido web` reads it only from `web.env` beside the saved Home (Core's `webEnvPath`), which only sets this variable. `nido web` passes the value from that one place to its processes; one exported in the shell doesn't count. The Web app's service (`nido web install`) gives Bun that same file with `--env-file`, which also keeps Bun from reading any other `.env`. It's not a `settings.json` key because agents can edit settings files, and opening the server is the owner's security decision.

The API writes through `PATCH /v1/settings`, with Core settings validation, and through the move routes, with Core's transfer: `POST /v1/nests/:nestId/moves/:id/run` runs a previewed move and `POST /v1/nests/:nestId/transfers/:id/recover` finishes one that didn't. A run takes the preview's ID, never a plan from the client, and records its approval as `local-api`; a preview made with `ifTaken: "replace"` moves the item at the target to trash first, recorded as `local-api` too. `POST /v1/nests/:nestId/uploads` saves uploaded files with Core's `receiveUpload`: it never writes in `.nido` or a `.git`, and puts nothing in place while a name it would take has no Merge, Replace, Keep both or Cancel choice from the client. What Replace and Merge replace moves to the Nest's trash, recorded as `local-api`: on a folder, Replace moves the old folder whole, a `.git` inside included; Merge never replaces a folder (see `filesystem-safety.md`); and every Replace or Merge that replaces something records it as `local-api` in `.nido/audit/uploads/`. `POST /v1/nests/:nestId/items/document/edits` saves a Page's edits with Core's `savePageFile`, never in `.nido` or a `.git`. `POST /v1/nests/:nestId/items/document/restore` puts a deleted Page back with Core's `restorePageFile`, never over an existing item and never in `.nido` or a `.git`, then tells the catalog the new file is the deleted item, so one inside a Git repository, whose ID is only in Nido's records, keeps its ID; a Page that's back already gets a save instead, and one in the Nest's trash comes back with Core's `restoreFromTrash` (beside what has its name, recorded as `local-api`) before the edits are saved on top. Both refuse a body whose formatting nests more than 32 levels deep (`MAX_FORMATTING_DEPTH`), or whose blocks do (`MAX_BLOCK_DEPTH`), before reading anything else: Core's Markdown writer slows sharply with nested formatting and holds the API meanwhile, and blocks nested thousands deep fail the save. Use Core's `renamePage` for `POST /v1/nests/:nestId/items/title` and record the change as `local-api`. Refuse a taken name without replacing the other item or adding a number. Never write page content inside `.nido` or `.git`. `POST /v1/nests/:nestId/items/fields/value` sets or clears one of a page's field values with Core's `savePageField`, and `POST /v1/nests/:nestId/items/fields/change` changes a page's own fields with Core's `changePageField`: each writes only frontmatter through Core's careful writer, the page's and, for a value with a choice its Collection's field doesn't list, the Collection's page too to add it, never in `.nido` or a `.git`, and checks the file hasn't changed since it was read, as a page save does.

`POST /v1/nests/:nestId/items/collection/change` edits Collection fields and views through Core's `changeCollection`. Never write inside `.nido` or `.git`. When renaming or removing a field or choice, update only affected items visible under the Web app's hidden-file settings. Ask before removing a choice from items that use it. Ask separately before writing to read-only items.

If the folder's page lacks a `nido:` block, use `ensureItemId` with `moveIntoFile` before retrying the change. Reuse any ID in Nido's records and remove the record after writing the ID to the file. If the page is read-only or in a Git repository, leave the file unchanged and refuse the edit.

When a view is renamed or removed, `changeCollection` updates matching Collection blocks on the Collection page in the same write. Use `updateCollectionBlocks` for the other pages.

`POST /v1/nests/:nestId/trash` moves an item to the Nest's trash with Core's `moveToTrash`, recorded as `local-api`. `POST /v1/nests/:nestId/trash/:entryId/restore` puts a trashed item back with Core's `restoreFromTrash`, recorded as `local-api`. The read routes that take `entry`, a trash entry's ID, read a trashed item from the trash and write nothing; no write route takes it. `POST /v1/nests/:nestId/items/delete`, `DELETE /v1/nests/:nestId/trash/:entryId` and `DELETE /v1/nests/:nestId/trash` delete for good with Core's `deleteItem`, `deleteTrashEntry` and `emptyTrash`, recorded as `local-api`; each needs `confirmed: true` in its body (see "Sensitive/Destructive Actions"), and `DELETE /v1/nests/:nestId/trash` also the `entryIds` its question counted, which are all it deletes. Agents aren't restricted from changing settings, moving, uploading, moving to trash, restoring from it, saving and restoring Pages, or changing their fields or a Collection's settings yet (there's no `permissions/agents.json`), and MCP has no writes.

Never:

- hard-code hostnames in code or config (`vite.config.ts` included); they come from `NIDO_TRUSTED_HOSTS`;
- make trusted hosts a `settings.json` key;
- add cross-site (CORS) headers to the API;
- loosen the guard, for example by skipping it for some routes or accepting any subdomain without a leading-dot entry.

## Target Direction

Every protected operation should resolve:

```text
principal
resource/scope
capability/action
current permission
preconditions/revision when relevant
```

Authorization is enforced by the authoritative service/Core boundary, not by presentation alone.

## Local vs External Principals

Local CLI use, Web sessions, MCP connections, connected external assistants, and background services may
have different authentication mechanisms.

They still map to explicit Nido principals/capability scopes before protected mutations.

## Ownership

Never authorize solely from caller-supplied:

- user ID
- object ID
- path
- Nest name
- repository path
- connector account name

Resolve canonical identity and permission on the trusted side.

## Client/UI Gates

Hidden buttons, disabled controls, prompt wording, or skill instructions are not authorization.

They are UX on top of enforced policy.

## Sensitive/Destructive Actions

Actions such as credential export, destructive deletion, broad context export, permission changes, and
repository/file moves may require stronger confirmation or may be unavailable to agents entirely.

Deleting for good always needs `confirmed: true`: Core refuses `deleteItem`, `deleteTrashEntry` and `emptyTrash` without it (`not-confirmed`, 400 from the API). Who may delete is in `agent-flow-parity.md`, "Current Gaps".

## Stale Authorization

Long-running operations and queued/background work must re-check permission/preconditions when the
authorization could have changed before mutation.

## Denial

Return structured denied outcomes where expected.

Do not leak unrelated private resource existence/details in denial messages.

## Tests

Cover relevant negative cases:

- unauthenticated/unpaired
- authenticated but unauthorized
- wrong resource scope
- revoked/expired permission
- stale revision/precondition
- correct permission

## Principle

Identify the principal, authorize the exact action, and enforce it where the state actually changes.
