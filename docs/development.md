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

Run the exact GitHub CI parity gate on Linux, Windows, or macOS (same command GitHub Actions runs):

```bash
bun run ci
```

`bun run ci` requires the exact Bun version pinned by `packageManager`, performs a frozen dependency install, and then runs three parts in order: `checks` (the repository check without the browser tests, and the version and Git whitespace checks), `stories` (the Storybook story tests), and `journeys` (the end-to-end journeys at every size). `bun run ci <part>…` runs only the parts you name. GitHub runs `checks` on Linux and Windows for every pull request, and on macOS once the pull request is out of draft, since the one macOS runner is slow. It runs `stories` and `journeys` in their own Linux jobs. When a push to `main` has the same files as the pull request head commit whose CI passed, it skips the jobs that run really tested and runs the rest, such as any browser job the pull request skipped. Otherwise it runs everything.

Run the CLI directly from the repository:

```bash
bun apps/cli/src/index.ts --help
```

Serve the built Web app and the API together on one port, `127.0.0.1` only:

```bash
bun run build:web
bun run start              # port 3001; add --port <n>, or set NIDO_API_PORT, for another
```

The API answers `/v1`, the build's files, and `index.html` for any other address, so a reload on a Page's address works. A missing file under `/assets/` gets a 404. `bun run start` fails if `apps/web/dist` has no build.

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
