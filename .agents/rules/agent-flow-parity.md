# Human and Agent Flow Parity

## Purpose

Humans and AI agents are both first-class Nido users.

If a human can do something through the CLI or Web, an authorized agent must be able to do it too. Don't build human-only features unless there's an explicit security or product block.

## One Shared Capability, Multiple Interfaces

Human and agent flows must use the exact same underlying Core logic.

Never build separate business logic for:

- CLI commands
- Web UI
- Fastify API routes
- MCP tools
- Agent skills

The interface and protocol can look different, but both flows must use the same:

- domain behavior
- validation
- identity rules
- permissions
- state transitions
- audit and recovery semantics

## Action lists

When you add or change a CLI command, add or update its entry in `apps/cli/src/command-actions.ts`. For API routes, keep `apps/api/src/action-routes.ts` up to date except for the three open routes. See “Adding a route” in `authentication-authorization.md`. Add new actions to `packages/core/src/actions/` or, for Chats, to `packages/chats/src/contract/actions.ts`.

If an action is defined in `packages/core/src/action-runs/`, use `runAction` in every client. The client must build the action context because `runAction` checks only the input. A person's confirmation comes from the client through the context, never from the action's input. Never let a request set the context's folder, Nest, or home-wide settings directly.

Use `defineWritingAction` for actions that change files in one turn. Set `turn` in the action's facts to `together` if it can run alongside other `together` changes in the same Nest. Otherwise, set it to `alone` and supply the paths the action moves or creates. If the action can't know its paths beforehand, return `undefined` to wait for all uploads. Never take a turn inside the Core functions the action calls.

Supply `readTurn` if an `alone` action must read files to find its paths or can change a second Nest. It runs once before the action requests its turn. Name the second Nest in `other`.

Use `defineManyTurnsAction` only for `steps` and `receive`. Choose `steps` when the steps can run independently and a single turn would make saves wait too long. Finish each turn before starting the next. Keep steps in the same turn if no other change may come between them. Only uploads may nest turns. For uploads, set `turn` to `receive`. While files arrive, the `receive` turn prevents moves of the destination folder and its ancestors. Saves and other uploads can continue. Take an `alone` turn inside the `receive` turn only to place the files.

Each client must supply `inTurn` in the context. The API uses `NestQueue`. For changes across two Nests, the API waits for both turns in real path order with `NestQueue.runInBoth`. Other programs can use Core's `withNestTurns` to wait in the same order. For CLI actions, pass `turnsIn` from `apps/cli/src/nest-turn.ts` as `inTurn`. It waits up to 30s for a turn and reports the wait once on stderr after 1s.

Preview a move or copy outside `inTurn`. Use `keepPlan` to store Core's plan in the client. Pass only the preview ID as input to the run action and return the stored plan through `keptPlan`. Never send the plan to the caller or accept a plan from the caller.

## Incremental Proving Slices

A thin human or agent adapter may land first when a vertical slice is explicitly being used to prove a new Core capability.

That is allowed only when:

- the shared capability already lives in Core;
- the first adapter stays thin and does not become a second policy owner;
- the missing counterpart is tracked as follow-up work in the active plan/queue;
- the slice is described as proving/incremental rather than product-complete;
- no security or permission semantics are temporarily weakened to make the proving surface work.

Parity remains the completion requirement for the supported product workflow; it does not require every adapter to land in the same commit.

## The Feature Checklist

When designing or reviewing any user-facing feature, answer these questions:

```text
1. What is the human flow (CLI / Web)?
2. What is the agent flow (MCP / API)?
3. Which Core capability do both call?
4. Does an existing skill cover this agent workflow?
5. If not, do we need to create or update a skill?
6. Are there intentional agent restrictions?
```

## Parity Does Not Mean Equal Privilege

Human and agent flows share capability semantics, but an agent does not automatically inherit the local
human owner's authority.

Intentional agent restrictions must be:

- documented
- enforced by authoritative permission/Core logic
- returned as a structured denial where practical
- covered by the agent flow and tests

Do not rely on skill wording or a hidden UI control as the security boundary.

See `.agents/rules/agent-permissions.md`.

## When to Create a Skill

Don't make a skill for trivial one-liners (like "get object by ID").

Create or update a Nido skill when an agent needs step-by-step guidance to execute a multi-step workflow.

Examples:

- `setup-nido`
- `create-project`
- `manage-repositories`
- `configure-sync`
- `configure-encryption`
- `reconcile-planning`
- `recover-or-rollback`

## Definition of Done for Features

A user workflow isn't done until:

1. The human flow works in CLI/Web.
2. The agent flow is wired up to the same Core capability.
3. Permissions and confirmation prompts are enforced.
4. The relevant Nido skill is created or updated when the workflow needs procedural guidance.
5. The agent flow is tested and verified.

## Current Gaps

- Over MCP, an agent can list folders, read files, find files by name pattern, search their text, search by word across all Nests and repositories or in a named worktree, and fetch a result by ID. Once the user allows an app to make changes, its agent can create pages and projects in Nests. It can also create folders and text files or edit text files in Nests and repositories. For everything else, use the CLI or API.
- The API requires a signed-in browser or the local program key for access to the Home. It can't tell a person from an agent running under the same account.
- An agent can preview, run and finish a move through the API with no person approving, the same as `nido move` and `nido recover`. An agent's Replace (`ifTaken: "replace"`) moves the item at the target to trash, also with no person approving. Limits and a person's approval for moves an agent runs come with agent permissions.
- A move, a restore or an upload whose name is taken and that sends no choice follows the Duplicate names setting, the person's: under Keep both the item lands beside the other, and under Replace the item already there goes to the trash, with no person asked.
- `nido nest adopt` and `nido nest unregister` work for any caller running as the Home's owner account, a person or an agent they started (Core's `adoptNest` and `unregisterNest` check the account, not who is typing). An agent can't confirm them yet: both need the slug typed in a terminal, and refuse without one. The agent's way to confirm, and the API and MCP routes, come with agent parity for every CLI command.
- People and agents can undo a change with `nido undo <id>`. The API accepts a change ID at `POST /v1/nests/:nestId/undos`. The upload route returns the change ID in `changeId`. If there’s no change record, a successful response sets `changeId` to `null`. A partial upload includes `changeId` only if Core recorded the change. To finish a stopped undo, use `nido recover <id>` or send `POST /v1/nests/:nestId/undos/:id/recover` to the Nest where the undo started. The app has no button for this.
- Turning version history on or off, reading its status and looking back at saved versions have only a CLI flow, `nido versions`, which agents use too, with `--yes` for a large first version. The API has no routes for it yet.
- Agents must not delete for good: not an item, a trash entry, or the whole trash. `nido delete` and `nido trash empty` enforce it by asking in a terminal, with no `--yes`. The API can't tell a person from an agent, so its delete routes can't refuse an agent that calls them directly, until agent permissions exist.

- Chats' API routes (`apps/api/src/chats-routes.ts`) are the agent flow for chats: list and read chats, start one, send a message, stop a turn, list and change favorites, and install an agent on Chats' supported list or cancel its install. An agent must not answer a chat's permission requests, change a chat's mode or add an agent outside that list through the API, and no CLI command, MCP tool or skill offers those three. The API still accepts answers from any authenticated sender.

## Intentional Exceptions

Leave adding a browser to a person. A browser signed in with a leaked API key could stay signed in after the key is replaced. Agents may still use the key to list browsers, sign them out, and cancel codes. See [Checking the sender](authentication-authorization.md#checking-the-sender).

Leave answering a connected app's request to make changes to a signed-in browser. Turning changes on in Settings also needs a signed-in browser. In the CLI, typing `write` in a terminal counts as a human's yes; without a terminal, an agent must ask the user before running `nido mcp set <app> write --yes`. Turning changes off, listing apps, and removing apps need no such answer. See [Checking the sender](authentication-authorization.md#checking-the-sender).

If an agent is deliberately barred from an action (e.g. destructive credential export):

- Document why.
- Enforce the guard in Core domain logic, not just in UI prompts.
- Don't author a skill that pretends the agent has unsupported powers.

---

## Principle

> If Nido lets a human do it, Nido must let an authorized agent do it too.
