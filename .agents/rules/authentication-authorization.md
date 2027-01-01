# Authentication and Authorization

## Purpose

Authentication answers who/what is acting. Authorization answers whether that principal may perform this
specific operation on this specific resource now.

Do not mix them.

## Current State

The API listens on loopback. Before checking the sender, the guard checks `Host` and any `Origin` against `localhost`, `127.0.0.1`, `[::1]`, and the owner's trusted hostnames. It returns 403 `forbidden-host` for any other name, even on open routes. This blocks DNS rebinding and requests from untrusted websites.

The owner widens the guard only through the `NIDO_TRUSTED_HOSTS` environment variable, read at startup: comma-separated hostnames, case-insensitive, accepted in `Host` and `Origin` with any scheme or port. A leading dot (`.example.com`) trusts that domain and its subdomains. A checkout reads it from its `.env`. An installed copy's `nido web` reads it only from `web.env` beside the saved Home (Core's `webEnvPath`), which only sets this variable. `nido web` passes the value from that one place to its processes; one exported in the shell doesn't count. The Web app's service (`nido web install`) gives Bun that same file with `--env-file`, which also keeps Bun from reading any other `.env`. It's not a `settings.json` key because agents can edit settings files, and opening the server is the owner's security decision.

### Adding a route

Add each new route to `ROUTE_ACTIONS` in `apps/api/src/action-routes.ts`. List its actions under the HTTP method and URL pattern. HEAD uses the GET entry. The API refuses to start if a route has neither a listed action nor an open mark.

Use `routeAction` from `apps/api/src/route-actions.ts` only to mark `GET /v1/health`, `POST /v1/sign-in`, and the built Web files as open. Keep these routes out of the table. Health and Web files also accept HEAD. Health returns `{"status":"ok"}`. Include a proof only for a valid challenge with a loopback `Host`.

Every other route requires a sender regardless of its table entry. Require a sender even for unknown paths under `/v1` (401 `not-signed-in`). The action list grants no permissions. Nothing uses it to check permissions yet.

Keep GET and HEAD read-only. `sign-in.integration.test.ts` checks that protected routes reject requests without a sender and compares Home files before and after non-streaming API GET requests.

### Checking the sender

- **Browser.** Match the session token hash and the request's `Host`, including the port. Try every cookie with the expected name until a session matches. A page on another port can set more cookies with that name. For changes, require the exact saved `Origin` (scheme, hostname, and port). For GET and HEAD, reject a different `Origin` or a `Sec-Fetch-Site` other than `same-origin` or `none` with 403 `other-address`. Plain HTTP reads can omit both headers.
- **Sign-in.** Require the exact serialized `Origin` (scheme, hostname, and any nondefault port). Reject paths and trailing slashes. If present, `Sec-Fetch-Site` must be `same-origin`. Otherwise the origin's host and port must match `Host`. A proxy can rewrite `Host`, so keep both values.
- **Local program.** Accept `Authorization: Bearer <key>` only with a loopback `Host` and no `Origin`. Programs running as the owner, including agents started by Chats, can read the key and run `nido web pair` locally.

Require a signed-in browser for `PATCH /v1/apps/:id` with `{allowed: true}` and for either answer to `POST /v1/apps/requests/:code`; return 403 `other-sender` for the program key. The key may turn changes off with `{allowed: false}`. Any signed-in sender may read `GET /v1/apps/requests/:code`.

Keep `Cross-Origin-Resource-Policy: same-origin`, `X-Frame-Options: SAMEORIGIN`, and `frame-ancestors 'self'` on the raw response so streams get them too. A route with its own CSP replaces the default policy. Keep the frame header in place.

### Protecting sign-ins

Require a signed-in browser for `POST /v1/devices/codes`. Return 403 `other-sender` for the API key. Check the session and save the code under the same file lock as sign-out. If sign-out removed the session first, return 401 `not-signed-in`. The CLI creates codes directly.

Before the CLI creates a pairing, send a random challenge to `GET /v1/health`. Require proof that the API shares the CLI's program key. Never send the key or follow redirects. A valid reply doesn't identify the program listening on that port. Another local program can relay the challenge to the API. Check only the port specified by `--port`. Without it, check only 6436 for an installed copy.

Keep the random token in an `HttpOnly`, `SameSite=Strict` cookie. HTTPS also requires `Secure` and the `__Host-` prefix. Hash the host and port into the name to avoid collisions across ports. The cookie requests 400 days. Core enforces the Home's inactivity limit (`devices.signOutAfter`) independently. Apply the old limit before the new one so expired sessions stay expired.

When a browser signs out, cancel the unused links and codes it created and close its live update streams immediately. Keep the sign-out response open so it can clear the current browser's cookie. Close a stream within 30s if its browser session ends for any other reason or if the API key used to open it is replaced.

Count code attempts by the last IP in `X-Forwarded-For` (the tunnel's entry), or `unknown` if invalid or missing. Count IPv6 visitors by /64 and IPv4 visitors by address, including IPv4-mapped IPv6 addresses. Loopback hosts share one count. Five wrong codes pause that visitor for 1m. Count each wrong guess against every pending code. Disable each code at 20 misses across visitors. Leave its link usable. Give used, expired, and invalid links the same refusal.

Keep `nido/access/<home key>/` in this computer's default state folder, outside the synced Home. Ignore `XDG_STATE_HOME` so the CLI and service share sign-ins. Store only hashes of links, codes, and session tokens in `access.json`. Keep `api-key` private to the account. On Unix, replace a key found accessible to others and discard sign-ins found writable by others. Check the parent folder before tightening its permissions, including at startup. If others could write to it, discard all sign-ins and replace the key. Windows skips Unix ownership and mode checks.

Keep each computer account's connected apps in `connections.json` in that folder. It holds each app's ID, claimed name, CLI word, where it runs, folders, rights, first and last use, when and where changes were allowed (settings, terminal, link, or app), and its last request to make changes (code, when asked, and answer). The code is no secret: answering requires a signed-in browser. Treat the list as empty if the file or folder was writable by others or the file's contents are unreadable. Drop saved apps when repairing an exposed folder. A local MCP app joins with read access on its first call; its name is unverified. Removing it does not block a program running as the owner: its next call adds it again. A failed save must not block an MCP read; report the reason on stderr.

Call Core's `mayChange` before every change a connected app makes. It re-reads the list when it changes; an unreadable, broken, or exposed list allows no app changes. It always refuses actions with `asksPerson` or `personOnly`. Reads must not depend on it. A request stays open for 24h and returns the same link while open. After a no, the app cannot ask again for 1h. The link uses the last trusted address where a browser signed in; a local app can fall back to localhost.

The list helps prevent an app from changing things through Nido by mistake or without a yes. It cannot stop a program running as the same account from editing files or the list, or running `nido mcp set <app> write --yes` itself.

`connectedApps.removeAfter` removes unused apps after 30 days by default. Save an app's last use at most once a minute.

Record replacements, sign-outs, changes to Automatic sign-out, pairing, sign-in, and failed attempts in `record.jsonl`. Also record app connections with their rights, changes allowed or turned off (app, new rights, and where the answer came from), app requests to make changes, removals from Settings, the terminal or inactivity, changes to the removal time, and lists discarded because the file was exposed or unreadable. Create it with mode `0600` on Unix so only this account can read or write it. Use the session ID for sign-ins. Never record a link, code (including a request code), token, or key. Each API process logs up to 10 failed attempts per hour and one notice when it skips more. Once the file exceeds 1 MiB, the next append rotates it to `record.1.jsonl`.

### Protected changes

For changes that leave an audit record, pass `askedBy(request)` to Core. Never take the authority or sender from the request body. Use `createBareRoutesApp` when testing these routes without the sign-in guard.

The API writes through `PATCH /v1/settings`, with Core settings validation, and through the move routes, with Core's transfer: `POST /v1/nests/:nestId/moves/:id/run` runs a previewed move and `POST /v1/nests/:nestId/transfers/:id/recover` finishes one that didn't. A run takes the preview's ID, never a plan from the client, and records its approval as `local-api`; a preview made with `ifTaken: "replace"` moves the item at the target to trash first, recorded as `local-api` too. The routes under `/v1/nests/:nestId/copies` use the same preview, approval, and Replace rules to copy items within a Nest. `POST /v1/nests/:nestId/uploads` saves uploaded files with Core's `receiveUpload`: it never writes in `.nido` or a `.git`, and puts nothing in place while a name it would take has no Merge, Replace, Keep both or Cancel choice from the client. What Replace and Merge replace moves to the Nest's trash, recorded as `local-api`: on a folder, Replace moves the old folder whole, a `.git` inside included; Merge never replaces a folder (see `filesystem-safety.md`); and every Replace or Merge that replaces something records it as `local-api` in `.nido/audit/uploads/`. `POST /v1/nests/:nestId/items/document/edits` saves a Page's edits with Core's `savePageFile`, never in `.nido` or a `.git`. `POST /v1/nests/:nestId/items/document/move-blocks` pauses other API saves in the Nest while Core moves blocks to another page or into new pages in a folder or Collection and updates links to them. `POST /v1/nests/:nestId/items/document/restore` puts a deleted Page back with Core's `restorePageFile`, never over an existing item and never in `.nido` or a `.git`, then tells the catalog the new file is the deleted item, so one inside a Git repository, whose ID is only in Nido's records, keeps its ID; a Page that's back already gets a save instead, and one in the Nest's trash comes back with Core's `restoreFromTrash` (beside what has its name, recorded as `local-api`) before the edits are saved on top. Both refuse a body whose formatting nests more than 32 levels deep (`MAX_FORMATTING_DEPTH`), or whose blocks do (`MAX_BLOCK_DEPTH`), before reading anything else: Core's Markdown writer slows sharply with nested formatting and holds the API meanwhile, and blocks nested thousands deep fail the save. Use Core's `renamePage` for `POST /v1/nests/:nestId/items/title` and record the change as `local-api`. If the folder name is taken, add the next available number to the folder name only. Never write page content inside `.nido` or `.git`. `POST /v1/nests/:nestId/items/fields/value` sets or clears one of a page's field values with Core's `savePageField`, and `POST /v1/nests/:nestId/items/fields/change` changes a page's own fields with Core's `changePageField`: each writes only frontmatter through Core's careful writer, the page's and, for a value with a choice its Collection's field doesn't list, the Collection's page too to add it, never in `.nido` or a `.git`, and checks the file hasn't changed since it was read, as a page save does.

`POST /v1/nests/:nestId/items/collection/change` edits Collection fields and views through Core's `changeCollection`. Never write inside `.nido` or `.git`. When renaming or removing a field or choice, update only affected items visible under the Web app's hidden-file settings. Ask before removing a choice from items that use it. Ask separately before writing to read-only items.

If the folder's page lacks a `nido:` block, use `ensureItemId` with `moveIntoFile` before retrying the change. Reuse any ID in Nido's records and remove the record after writing the ID to the file. If the page is read-only or in a Git repository, leave the file unchanged and refuse the edit.

When a view is renamed or removed, `changeCollection` updates matching Collection blocks on the Collection page in the same write. Use `updateCollectionBlocks` for the other pages.

`POST /v1/nests/:nestId/trash` moves an item to the Nest's trash with Core's `moveToTrash`, recorded as `local-api`. `POST /v1/nests/:nestId/trash/:entryId/restore` puts a trashed item back with Core's `restoreFromTrash`, recorded as `local-api`. `POST /v1/nests/:nestId/undos` calls `undoChange` with the change ID. Core applies the same checks as the reverse action and records the undo as `local-api`. To redo the change, pass the undo’s ID as `changeId`. A client can supply a request ID so retries with that ID don’t repeat the action. `GET /v1/nests/:nestId/undos/:id` returns the status or result without changing files. The read routes that take `entry`, a trash entry's ID, read a trashed item from the trash and write nothing; no write route takes it. `POST /v1/nests/:nestId/items/delete`, `DELETE /v1/nests/:nestId/trash/:entryId` and `DELETE /v1/nests/:nestId/trash` delete for good with Core's `deleteItem`, `deleteTrashEntry` and `emptyTrash`, recorded as `local-api`; each needs `confirmed: true` in its body (see "Sensitive/Destructive Actions"), and `DELETE /v1/nests/:nestId/trash` also the `entryIds` its question counted, which are all it deletes. Agents aren't restricted from changing settings, moving, uploading, moving to trash, restoring from it, undoing changes, saving and restoring Pages, or changing their fields or a Collection's settings yet (there's no `permissions/agents.json`), and MCP tools check the app's permission before creating pages, projects, folders, or text files or editing text files. A local app that supports MCP elicitation can show the question. The temporary permission store forgets answers when `nido mcp` exits.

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
