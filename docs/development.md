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

## Reach Nido through your own domain or tunnel

The local API (with the Web app it serves) and the Web dev and preview servers accept requests only for `localhost`, `127.0.0.1` and `[::1]`. To reach them through another address, such as a Tailscale name or a tunnel, list it in `NIDO_TRUSTED_HOSTS`:

```bash
# .env in the main checkout; each worktree's .env is a symlink to it.
NIDO_TRUSTED_HOSTS=nido.example.com,.my-tunnel.example
```

- Separate entries with commas. Case doesn't matter.
- An entry with a leading dot (`.my-tunnel.example`) trusts that domain and all its subdomains.
- Start the API and the Web server with the same value.
- An installed copy's `nido web`, and its Web app service, read it from `~/.config/nido/web.env` instead (beside the saved Home), never from `.env` or the shell. Run `nido web restart` after you change it.

List only addresses that are private to you, such as a Tailscale name, or behind a login, such as Cloudflare Access. Never list a public link: anyone who can reach a listed address can read and change your Nido.
