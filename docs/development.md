# Development

Requires the exact Bun version pinned by `packageManager` in the root `package.json`.

Install dependencies:

```bash
bun install --frozen-lockfile
```

Run the full repository check (CI runs it on every pull request):

```bash
bun run check
```

Run the CI checks on Linux, Windows, or macOS:

```bash
bun run ci
```

After a frozen dependency install, `bun run ci` runs four parts in this order.

1. `checks` runs `bun run check` without browser tests or Web unit tests, then checks versions and Git whitespace.
2. `web-unit` runs the Web unit tests.
3. `stories` runs the Storybook tests.
4. `journeys` runs the end-to-end journeys at all configured screen sizes.

Use `bun run ci <part>…` to run just the parts you name. To run one journey shard, use a command such as `bun run ci journeys --shard=2/3`.

Every push to a pull request, including a draft, runs `checks` and `web-unit` in one job on Linux and in parallel jobs on Windows. Linux runs Storybook tests in one job and journeys in three parallel shards. Pull requests skip each suite unless the changes could affect it.

The macOS workflow runs `checks` and `web-unit` in parallel when you open or reopen a ready pull request, mark a draft ready, or push to a ready pull request. Marking a draft ready starts only those two jobs. A new push or a return to draft cancels the previous macOS run. Both jobs show as skipped on drafts. Wait for both to pass before merging.

On a push to `main`, GitHub runs the Linux and Windows checks, story tests, and journeys unless the files match the merged pull request's head commit and CI passed for that commit. In that case, it reuses results from the newest passing run. All three Linux and Windows jobs must pass to skip the platform checks. GitHub reruns a browser suite if any of its jobs skipped or failed to complete the tests.

After every merge, `main` saves the macOS install cache. It never runs the macOS checks or reads their results. If two changes together break only macOS, the next ready pull request will show the failure.

Run the CLI directly from the repository:

```bash
bun apps/cli/src/index.ts --help
```

Serve the built Web app and the API together on one port, `127.0.0.1` only:

```bash
bun run build:web
bun run start              # port 3001; add --port <n>, or set NIDO_API_PORT, for another
```

The API answers `/v1`, the build's files, and `index.html` for any other address, so a reload on a page's address works. A missing file under `/assets/` gets a 404. `bun run start` fails if `apps/web/dist` has no build.

Or run the copy of Nido you're in with `nido web`, until Ctrl+C. In a checkout it's a dev build: the API and the background monitor with `bun --watch`, and the Vite dev server, on the first free port of 6440–6449 (or of `NIDO_WEB_DEV_PORTS`, such as `6450-6459`). An installed copy serves its built Web app on 6436. `--port <n>` picks another port.

An installed copy can also keep its Web app running in the background, on 6436, started again at every boot or login (Linux and macOS): `nido web install`, then `nido web status`, `stop`, `restart` or `uninstall`. `nido home use` restarts it when it's running, so it serves the new Home. A checkout can't install it; run `nido web` there instead.

## Sign a browser in

After updating, sign in once in each browser. If you're already signed in on another device, open **Settings › Devices › Add a device**. On the new device, scan the QR code in the dialog or enter the 8-character code on the sign-in page. Keep the dialog open until the new browser signs in. If you close the dialog, close the tab, or reload the page, Nido cancels the unused link and code if the request reaches the API.

At `127.0.0.1`, `localhost`, or `[::1]`, the dialog shows only the 8-character code. A QR code would point to the phone itself. Enter the code at any address for the same Nido. After 20 wrong guesses across all visitors, the 8-character code stops working. If the dialog shows a QR code, you can still scan it until it expires.

To pair from the terminal, start the Web app. Open another terminal as the account that owns the Home and run `nido web pair`. In a checkout, run `bun apps/cli/src/index.ts web pair` from the same checkout. The CLI and the Web app service use the same sign-in folder even if only your shell sets `XDG_STATE_HOME`.

Scan the QR code in the dialog or terminal, or open the printed link, to go to the start page. To open the page you requested, enter the 8-character code in that tab. Signing in uses up both the link and the code. They expire after 10m. The browser leaves the secret after `#` out of the page request, so it won't appear in the tunnel's URL log.

Before creating a code, the CLI sends a random challenge to `GET /v1/health`. The CLI never sends its key or follows redirects. It stops unless the reply proves the API shares its key. If you just updated, restart the Web app. Check that both commands use the same copy of Nido, account, and Home.

The Web app and CLI use `uqr` 0.1.3, which has no dependencies, to encode the sign-in link. The CLI draws the QR code in black on white when color is on and assumes a dark background otherwise. It skips the QR code if the terminal is too narrow.

- With `--port <n>`, the CLI checks only that port and the link uses `http://127.0.0.1:<n>`. Use the port serving the **page**. For `bun run start` that's 3001 by default.
- Without `--port`, an installed copy checks only port 6436 and prefers the most recently used browser address still trusted by `NIDO_TRUSTED_HOSTS`. A checkout skips saved addresses and checks the dev ports in order until it gets a valid reply. Without a saved address, the link uses HTTPS with the first explicit hostname in the list. With no explicit hostname, it uses `127.0.0.1` on the matching port.
- For separate `bun run dev:api` and `bun run dev:web` servers, give both the same `NIDO_API_PORT` (default 3001). If Vite prints port 5173, run `bun apps/cli/src/index.ts web pair --port 5173`. Enter the code in the tab at the address you normally use.

The check can't tell which program is listening on a port. Another program on this computer can take a dev port and relay the challenge to the real API. If you run programs you don't trust, use `nido web pair --port <n>` with the port printed by `nido web`.

In **Settings › Devices**, review the browsers listed under **Signed-in devices**. Choose **Sign out** beside a browser and confirm to end its session immediately. Under **Automatic sign-out**, set **Sign out inactive devices** to **7 days**, **30 days** (the default), **90 days**, or **Never**. The setting applies to every browser in the Home. Shortening the limit signs out browsers already inactive that long. Increasing it won't restore expired sessions.

To sign in again, get a new code from a signed-in browser or run the pairing command again. While the sign-in page is open, keyboard shortcuts won't affect the app behind it. Signing in resumes work in all tabs at the same address in that browser. Open editors keep unsaved text.

Signing out a browser closes its live update streams immediately. The API closes a stream within 30s if its browser session ends for any other reason or if the API key used to open it is replaced.

## Reach Nido through your own domain or tunnel

The API accepts `localhost`, `127.0.0.1`, and `[::1]` by default. The dev server can also serve the page at other IP addresses and `*.localhost` names, but the API still checks the forwarded hostname. To use another name, add it to `NIDO_TRUSTED_HOSTS`.

```bash
# .env in the main checkout; each worktree's .env is a symlink to it.
NIDO_TRUSTED_HOSTS=nido.example.com,.my-tunnel.example
```

- Separate entries with commas. Case doesn't matter.
- An entry with a leading dot (`.my-tunnel.example`) trusts that domain and all its subdomains.
- Start the API and the Web server with the same value.
- An installed copy's `nido web`, and its Web app service, read it from `~/.config/nido/web.env` instead (beside the saved Home), never from `.env` or the shell. Run `nido web restart` after you change it.

Keep the address private or put it behind a login. Use HTTPS and reserve the hostname for Nido, [even across ports](../SECURITY.md#how-nido-is-meant-to-run). Listing a hostname lets you reach the sign-in page. You still need to sign in at that address.
