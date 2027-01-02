# Repo Structure

## Purpose

Define where code belongs, what each workspace owns, and when a new package is justified.

## Target Monorepo Pattern

Nido is a TypeScript monorepo, with runnable applications in `apps/` and shared libraries in `packages/`:

```text
repo/
├── apps/          # runnable/deployable applications
├── packages/      # reusable internal libraries/packages
├── tools/         # optional repo-wide tooling/scripts
├── .github/       # CI/workflows
├── package.json
├── bun.lock
└── tsconfig.json
```

This is a reference, not a checklist of folders to create. Use the categories below to decide where new code belongs.

## Structural Categories

### `apps/`

Runnable, deployable, or independently operated product surfaces.

Examples:

- web app
- API service
- CLI
- MCP server
- desktop app
- mobile app
- worker/service
- docs app

### `packages/`

Reusable internal code with a real package boundary.

Examples:

- domain/core library
- UI/design system
- SDK/client
- database layer
- storage capability
- integration library
- shared schemas/types
- reusable tooling/config

These are placement examples, not packages Nido must create.

## Placement Decision

Before creating or moving code:

1. **Runnable or deployable on its own?**
   → `apps/<name>`

2. **Reusable code already owned by an existing package?**
   → keep it in that package.

3. **Reusable code with a real independent package boundary?**
   → propose `packages/<name>`.

4. **Specific to one app?**
   → keep it inside that app.

5. **Repo-wide development/maintenance tooling?**
   → use the existing tooling location, or propose `tools/` if a dedicated boundary is actually useful.

Do not invent another top-level source category when `apps/` or `packages/` already fits.

## Structural Anti-Patterns

Do not create parallel top-level source trees such as:

- `frontend/`
- `backend/`
- `server/`
- `client/`
- `services/`
- `shared/`
- `lib/`
- `src/`

when the code belongs under `apps/` or `packages/`.

Also:

- do not put runnable apps in `packages/`
- do not put reusable libraries in `apps/`
- do not create dumping-ground packages like `common`, `misc`, or `helpers` without a clear job

## Current Monorepo Layout

```text
apps/
├── api/                 → Fastify API adapter
├── chats/               → Chats service: runs the Chats engine on a local socket
├── mcp/                 → MCP server over stdio for reading, creating, editing, and moving files
├── cli/                 → Terminal CLI application
└── web/                 → React Web frontend
packages/
├── chats/               → Chats: chatting with coding agents over ACP
├── core/                → Core domain logic, models, schemas, and storage abstractions
└── ui/                  → Nido's design tokens, shared by Web and the Chats screens
e2e/                     → Playwright journeys through the Web app, API and Core on a sample Home,
                           and the opt-in read-only check of your real Home in e2e/real-home/
```

## Package & App Ownership

### `packages/core`

Owns Nido business logic and domain behavior:

- browser pairing, sessions, connected apps, the local program key, and the access record in `src/access/`
- domain models and schema validation
- application services and workflows
- storage, persistence, and filesystem abstractions
- shared safety settings for all Git commands and the Git runner for version history in `src/git/`
- version history in `src/versioning/`: its settings, the rules for which files each version includes, and the histories in the Home, which Core creates, opens, locks, and saves versions to
- the action runner and associated input and answer schemas in `src/action-runs/`
- stable shared contracts exposed to adapters

**Rule:** Core stays pure. It never imports from `apps/**`.

Keep all imports for `@nido/core/actions` within `packages/core/src/actions/`. The Chats contract may use this entry only with `import type`.

### `packages/chats`

**Current State:** Every entry has code. The screens reach the app only through `ChatsHost` (`src/client/host.ts`), which each app gives. The test tools hold a fake ACP agent that plays a script, in `src/testing/fake-agent/`. React is a peer dependency, as in `packages/ui`.

Owns Chats, in five entries:

- `@nido/chats/contract` (`src/contract/`): types and zod schemas the engine and the browser share, and `@nido/chats/contract/guards`, the small checks the browser uses on answers instead of the schemas
- `@nido/chats/server` (`src/server/`): the engine, which runs agents over ACP in Bun
- `@nido/chats/client` (`src/client/`): browser logic with no components
- `@nido/chats/screens` (`src/screens/`): the React screens
- `@nido/chats/testing` (`src/testing/`): test tools, and `@nido/chats/testing/replay`, which plays a recorded event stream back for the demo and the stories

**Rules:**

- Import Core only through the entries in its `package.json` `exports`, never its internals.
- Never import an app.
- The contract, client and screens run in the browser, so they never import the server.
- The screens import only `@nido/ui`, the client, the contract's types (`import type`), and outside npm packages. No other Nido package and no Node or Bun built-in.
- The contract's guards import types only, so zod never reaches the browser.
- The replay (`src/testing/replay.ts`) runs in the browser too, so it imports types only.

`packages/chats/src/boundary.integration.test.ts` enforces it.

### `packages/ui`

**Current State:** Every basic component is in the package. Only the toast's story stays in `apps/web/src/components/ui/`, since it shows the Web app's `InlineCode`.

Owns Nido's look, for every client:

- the design tokens in `@nido/ui/tokens.css`: colors, type, spacing, shapes, elevation and motion, in light and dark
- the bundled color themes and fonts, and their helpers (`@nido/ui`)
- the code colors: the `--syntax-*` tokens, `syntaxHighlighter`, which gives each Lezer tag one of them, and `codeLines`, which colors a code block outside the editor (`@nido/ui/syntax`, from `src/syntax/`)
- the parsers Nido copies to color code without an editor, so far SQL's (`@nido/ui/syntax/sql`, from `src/syntax/sql/`)
- the style test, which measures components against shadcn's values in stories (`@nido/ui/style-test`, from `src/style-templates/`)
- the basic components, such as the button, input, switch and tooltip, and the `cn` class helper they use (`@nido/ui`, from `src/components/` and `src/cn.ts`)
- the icon component `UiIcon`, the icons Nido bundles, and the loader for the drawings of chosen icons it doesn't bundle (`@nido/ui`, from `src/icons/`). The app gives the user's chosen icons and the icon data folder through `UiIconProvider`
- the side panels around the main panel, one component for either edge (`SidePanel` with its `position`, from `src/panels/`). The app decides what they show and keeps their widths
- the shell's parts, including `ActivityBar` in `src/activity-bar/`. Its `position` sets the side. Web supplies the views and their menus through `PanelViewsBar`

**Rules:**

- Never import an app or Chats.
- Import Core only with `import type`, from the entries in its `package.json` `exports`. The one exception is `@nido/core/icon-roles`, the icon role registry `UiIcon` resolves roles with, which imports nothing.

`packages/ui/src/boundary.integration.test.ts` enforces it.

### `apps/api`

**Current State:** Fastify binds to loopback. Every route passes the address guard and declares an action. The sender check protects access to the Home (see [authentication and authorization](authentication-authorization.md)).

**Target Direction:**

Owns the Fastify HTTP / REST / WebSocket / Server-Sent Events transport:

- HTTP routes and middleware
- request validation and response mapping
- server lifecycle and auth transport

**Rule:** Call Core services. Do not write separate business logic here.

### `apps/chats`

**Current State:** The background monitor starts it, starts it again after a crash, keeps it across a monitor handover and stops it on `nido daemon stop`. `bun run dev:chats` still starts it by hand. Its socket answers `GET /v1/health` and the Chats routes the API passes on to it (`apps/api/src/chats-routes.ts`).

Owns the Chats service, the one process per Home that runs the Chats engine:

- the engine's host port, built on Core
- the local socket it listens on (a named pipe on Windows), and its lock, health file and log in the Chats state folder's `service/` (Core's `chatsServicePlaces()`)

**Rule:** Run agents only through `@nido/chats/server`, and keep Chats logic in `packages/chats`.

### `apps/mcp`

**Current State:** The CLI loads this server for `nido mcp`. It serves one skill and 17 tools over stdio. Nine tools work without permission to make changes. The other eight create or edit items, rename pages, preview or run moves, or finish stopped transfers. Changes that need exclusive access to a Nest run in `change-program.ts`, which can outlive the server. Set `changes` on every tool that requires permission, including previews. `register()` checks permission before the tool runs its Core action.

**Target Direction:**

Owns the Model Context Protocol (MCP) server for AI agents:

- MCP tool declarations and handlers
- MCP resource providers
- protocol-level serialization

**Rule:** Wrap authorized Core capabilities. Do not create separate agent-only domain rules.

### `apps/cli`

Owns Nido's terminal UI:

- CLI commands, flags, and arguments
- interactive prompts, wizards, and terminal output
- setup, Nest/Project management, repo management, inspection, and other CLI workflows

### `apps/web`

Owns the React Web UI:

- UI components and layouts
- frontend state and hooks
- API consumption through the API boundary

**Rule:** Keep domain rules out of React components. Never import Core code into Web code, except from the browser-safe Core entries, which hold no code that touches files:

- `import type` from `@nido/core/settings-contract` (it imports only zod, and the import is erased at build);
- `import type` from `@nido/core/content-contract`, the shapes of the API's content answers (it imports only other type-only contract files);
- `import type` from `@nido/core/daemon-contract`, the shape of `GET /v1/home`'s answer (it imports only another type-only file);
- `import type` from `@nido/core/fields-contract` for API requests and responses related to page fields and Collection views;
- imports from `@nido/core/icon-roles` and `@nido/core/setting-choices`, which import nothing;
- imports from `@nido/core/addresses`, the pure functions that build and read an item's address (its kind letter, title, compact ID and Nest segment), which imports only erased types from the content contract;
- imports from `@nido/core/item-modes`, the modes an item offers and those its address most likely offers, which imports only erased types from the content contract and Core's pure media types (`media-types.ts`), which import only erased types;
- imports from `@nido/core/move-review`, shared defaults for move previews and link results, which imports only erased types from the content contract;
- imports from `@nido/core/durations`, Core's pure duration format, which imports nothing;
- imports from `@nido/core/trash-text`, shared wording and times for trash items, which imports only Core's pure duration format (`durations.ts`) and `setting-choices`, both importing nothing;
- imports from `@nido/core/trash-shows`, which trashed items each list's Trash shows and the words for each, which imports nothing;
- imports from `@nido/core/markdown-reader`, Core's Markdown reader (`readMarkdownBlocks()`) and the rule for links with a scheme (`schemeLinkTarget()`), which read only the text they're given. Everything it reaches imports only the parser's packages and `uuidv7`, never a Node built-in; `packages/core/src/content/browser-entries.test.ts` checks it;
- imports from `@nido/core/page-text`, Core's Page writer (`textWithEdits()`, `pageBody()`), which writes edits into a Page's text as a save does, for copying what a Page shows before it has saved. It too reads only the text it's given: everything it reaches imports only the parser's packages, `uuidv7`, `github-slugger`, `get-east-asian-width` and `mdast-util-to-markdown`, never a Node built-in, as `browser-entries.test.ts` checks.

`apps/web/src/core-contract-boundary.test.ts` enforces it.

---

## Agent Asset Structure

Source-repository agent assets belong under:

```text
AGENTS.md
.agents/rules/
.agents/skills/          # built-in source procedures when present
```

Installed runtime agent assets belong under the Nido Home managed namespace:

```text
<nido-home>/.nido/agents/
```

Do not treat installed runtime assets as source-repository engineering rules, or source rules as per-user
runtime permission state.

## Package Creation Rule

Do not create a new package just because a concept has a name.

Start with focused internal modules inside the package that already owns the behavior. See `.agents/rules/modularity.md`.

A new workspace package needs a real boundary, such as:

- multiple meaningful consumers
- independent runtime or dependency requirements
- a stable reusable contract
- a distinct ownership/capability boundary

Creating a new package requires **explicit human confirmation**.

## Local Package Documentation

Add package-local `README.md` or `AGENTS.md` only when a package has real local rules, like `apps/web`.

Do not create empty docs just for symmetry.

## Structure Maintenance

When adding, moving, renaming, or deleting an app, package, or major directory:

- verify workspace config
- update imports
- update scripts/build/test config
- update affected docs, `.agents/rules/repo-structure.md`, and root `AGENTS.md`
- search for stale paths
- do not leave compatibility folders or duplicate structure unless there is a real requirement

See `.agents/rules/instruction-maintenance.md`.

---

## Principle

> Put domain logic in Core. Keep adapters thin. Prefer internal modules until a real package boundary exists.
