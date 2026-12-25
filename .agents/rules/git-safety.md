# Git and Worktree Safety

## Purpose

Git state is shared state. Inspect exact targets and preserve work you do not own.

## Preflight

Before consequential Git work, establish:

```text
ROOT
BRANCH
HEAD
UPSTREAM/BASE when relevant
STAGED CHANGES
UNSTAGED CHANGES
UNTRACKED CHANGES
WORKTREES when relevant
```

Do not assume directory name proves branch identity.

## Planned Git Operations

Before committing, splitting branches, folding fixes, or preparing stacked PRs, check the intended commit and PR boundaries in `change-discipline.md`.

Don't rewrite a parent branch just to reorganize a child. Before any authorized history rewrite, save a backup reference and identify exactly which commits may change. Afterward, verify the rewritten history and final tree using the checks below.

Planning a Git operation doesn't authorize doing it. Follow the approval rules below.

## Preserve Existing Work

Never discard, hide, or rewrite unknown/pre-existing work.

High-risk operations require explicit authorization and exact target understanding:

- `git reset --hard`
- broad restore/checkout
- `git clean`
- stash of unknown/shared work
- rebase/history rewrite
- force push
- branch/worktree deletion

One exception: rebasing your own PR branch on `origin/main`, as "Keeping a PR Branch Current" says.

## Staging

Stage only task-owned paths/hunks.

Avoid `git add .` / `git add -A` in a dirty shared checkout unless the user explicitly wants all current changes.

Inspect staged diff before committing.

## Commits and Pushes

Git operations need their own explicit authorization:

- A request to commit authorizes committing, not pushing.
- A request to push authorizes pushing, not force-pushing or rewriting history.
- Never reset branches or unrelated work, broadly clean untracked files (`git clean`), force-push, or rewrite history unless that specific operation is explicitly authorized. The one exception is "Keeping a PR Branch Current" below.
- Never create commits or push to remotes without explicit user instruction. One exception: once the local checks pass, push the branch to open its draft PR, as `commits-and-prs.md` ("Pull Requests") says.

Read-only git inspection (`git status`, `git diff`, `git log`) is always safe to run.

When authorized:

1. verify root/branch/HEAD;
2. stage exact owned changes;
3. inspect staged diff;
4. run required verification;
5. perform the requested history action;
6. report resulting SHA/status.

## Keeping a PR Branch Current

When your own PR branch conflicts with `main`, or is behind it in a way that matters (for example, it needs a fix that landed on `main`), rebase it on `origin/main` and push it with `git push --force-with-lease`. You don't need a separate request for this.

- Only your own PR branch that targets `main`. Never `main` or anyone else's branch.
- Only a branch no other branch or PR is built on. For the parent of a stacked PR, ask first and tell whoever builds on it.
- Never `--force` without the lease.
- Never while the PR's `Check (macOS)` job is in its check step. Wait for that step to finish.
- Resolve conflicts so both sides keep what they meant. Regenerate lockfiles with Bun (`bun install`), never manually.
- Rerun the local checks in `verification.md` ("Local and GitHub Verification") before pushing. Then wait for CI and the reviewer to run again on the new head: their earlier results don't count.

Every other history rewrite still needs an explicit request: rewording or squashing commits, resets, and rebasing someone else's branch.

## Curating History Before a Merge

When fix commits pile up on a branch before it merges (review fixes, CI fixes), **ask the human first; never fold or rewrite on your own.** Show the options:

- **Keep** the fix commits as they are.
- **Fold pure fixes** (a defect, a wording fix, a missing or flaky test) into the commit that introduced the code, keeping that commit's author and dates. Design changes, refactors and rule changes stay their own commits.
- **Squash the newest commits by purpose**, when several of them fix the same thing; older commits stay untouched.

For each candidate, name its target (found with `git blame` on the lines the fix changes) and say whether it folds cleanly. Fold only what applies without conflicts.

Never rewrite `main`. Rewrite a shared branch only after telling whoever builds on it. After any rewrite, check that the final code is identical, the original authors and dates are kept, and every commit whose content changed passes the local checks in `verification.md` ("Local and GitHub Verification"). CI checks the branch's new head.

## Worktrees

Do every branch's coding, checks and verification in its own worktree at `<main checkout>/.worktrees/<name>`. Never make a second copy of your checkout to work in, never work in `/tmp`, and never create a worktree anywhere else. `/.worktrees/` is Git-ignored.

One exception: to measure or check `main` itself (a before run, such as `bun run measure:large-page`), you may run it read-only in the main checkout, which stays on `main`, instead of restoring `main`'s code in your worktree. Only when all of these hold:

- Before the run, the main checkout's `git status` is clean and its `HEAD` is at `origin/main`.
- Make no edits, commits, installs or scratch files there.
- Write the output to your worktree.
- After the run, check that the main checkout's `git status` is still clean.

Create a worktree only for a branch you'll work on. Every new worktree gets all three of these, in this order:

1. **Create it under `.worktrees/`.** From the main checkout: `git worktree add .worktrees/<name> -b <branch> origin/main`.
2. **Link `.env`.** In the new worktree: `ln -s <main checkout>/.env .env`. The symlink keeps local settings such as `NIDO_TRUSTED_HOSTS` in one file. Never copy it, and never commit it.
3. **Install.** In the new worktree: `bun install --frozen-lockfile`. Bun hardlinks the package files from its shared install cache, so another worktree's `node_modules` costs almost no extra disk. Don't symlink `node_modules` to the main checkout's: its workspace links (`node_modules/@nido/core -> ../../packages/core`) would then point at the main checkout's source, not the worktree's.

Playwright's browsers come from one shared cache. Don't install them per worktree.

When a branch adds, removes or updates a dependency (see `tooling.md`), run the `bun add`/`bun remove`/`bun update` or `bun install` in that branch's worktree only. The other worktrees and the main checkout keep their install until they get the change from `main`.

Scratch files go in the worktree's `.scratch/` folder (`change-discipline.md`, "Temporary Work").

Before removing a worktree, inspect branch, HEAD, dirty state, untracked files, and commits that may exist nowhere else.

## Principle

Know the exact checkout and exact changes before modifying history.
