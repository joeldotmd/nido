# Change Discipline and Safety

## Purpose

Make the smallest change that completely solves the problem. Don't touch unrelated files or overwrite dirty working state.

## Planning Commits and PRs

Plan how work will be committed and reviewed before implementation starts. Do this during implementation planning and revisit it during plan reviews, code reviews, and PR preparation. Don't wait until the end to decide how to split the changes.

- **Split by behavior, not package**: Keep the changes for one feature together, even when they touch Core, API, CLI, Web, and tests. Don't make separate commits just because files live in different packages. A separate commit for one package is fine when that part is useful and testable on its own, such as a Core capability that other packages build on later.
- **One purpose per commit**: Make one coherent change a reader can understand and test. Keep unrelated features, fixes, and refactors separate.
- **Keep commits working**: Each commit builds and passes the relevant checks. Readers should be able to inspect, test, and revert it without relying on later fixes.
- **Prefer focused PRs**: Each PR covers one feature, user journey, or independently useful infrastructure change. Split large checkpoints into smaller, mergeable PRs when practical, rather than relying on a curated giant PR.
- **Prefer independent PRs**: Use separate PRs when changes can be reviewed and merged without depending on another unmerged branch. Keep tightly coupled changes together when splitting them would leave an incomplete or untestable PR.
- **Use stacked PRs only for real dependencies**: A stacked PR targets another unmerged PR's branch. Use stacks when one focused change genuinely depends on another; they're optional, not the default. Each layer must be reviewable and testable. Don't create dependencies just to make more PRs. Plan the bases, merge order, and possible rebases before using a stack.
- **Keep Core authoritative**: Cross-package commits don't move business logic out of Core. Adapters stay thin.
- **Keep rules with their changes**: Update an instruction made false by a change in the same commit, not at the end. Put implementation details in code comments or docs, not in agent instructions (see `instruction-maintenance.md`).

### Before Implementation

For work expected to produce commits or PRs, identify:

1. The intended PRs, what each delivers, and their dependency and merge order.
2. The planned commits, draft subjects, and what each commit includes.
3. How each commit and PR will be checked.
4. The branch and base for each PR, plus any expected merge or rebase steps.

A small fix only needs a short plan. For exploratory work, sketch the PR boundaries and a provisional commit breakdown, then refine them before implementation. Don't invent exact commits before the scope is clear.

Review the breakdown with the human when scope, dependencies, or Git history operations need a decision. Keep the plan current when implementation changes; don't force an outdated split.

### During Reviews

Review the Git organization alongside the code:

- Do commits mix unrelated behavior, or split one feature into package-specific steps for no reason?
- Does each commit build, pass relevant checks, and have a subject that matches its diff?
- Does the PR cover one coherent change, or would independent work be easier to review separately?
- Should pure review or CI fixes be folded into the commits that introduced them?
- Do stacked PR bases, dependencies, and merge order still make sense?

Flag meaningful problems before merge. Follow `git-safety.md` before rewriting history, and `commits-and-prs.md` for subjects, titles, and descriptions.

### Vertical Delivery

When it proves a user journey faster, implement the Core behavior, expose it through one client, test the real flow, then expand it to the other clients. That's an implementation order, not a required commit or PR split.

## Dependencies

Don't add packages on a hunch. Add dependencies only when an active requirement actually needs them, and add them to the specific workspace package (`bun add <pkg> --cwd <workspace-path>`).

Never manually edit `bun.lock`.

## Generated Files

Don't edit generated files manually. If generated code needs to change, update the source or generator and rebuild.

## Filesystem Safety

Never move, delete, rename, or overwrite user-owned folders, data, or git repositories without explicit permission. When moving directories, keep Nido object IDs stable.

## Git

Git operations follow `.agents/rules/git-safety.md`. Write commit messages, PR titles, and PR descriptions by `.agents/rules/commits-and-prs.md`.

## Secrets

Never add, print, log, or commit:

- API keys
- access tokens
- passwords
- encryption keys
- OAuth secrets
- pairing credentials
- private user content not required by the task

Use secret references/storage mechanisms when implemented.

## Temporary Work

Put every file you make only to do the work in `.scratch/` at the root of the worktree you're working in: PR titles and descriptions, review reply drafts, CI logs and downloaded job output, helper scripts, patches, screenshots, notes and test output. It's Git-ignored, so none of it can be committed.

Never write these files anywhere else: not in `/tmp`, the main checkout, the folder that holds the repositories, any Nest, another repository, or any other folder outside your worktree. Those folders can be synced to the user's other devices.

A file meant to be kept, such as a plan, a review or a report, goes where its own rules or the user say, never as a loose file in a top folder.

Don't point `TMPDIR` at `.scratch/`. Tests create temporary Homes and Git repositories under `os.tmpdir()` and expect it to be outside any Git repository; inside the worktree, some content traversal tests fail.

`.scratch/` goes away with the worktree when it's removed after the PR merges. Nothing else needs cleaning up.

## Preserve Code Context

- Don't remove comments, JSDoc/TSDoc, TODOs, or architectural notes as unrelated cleanup.
- If changed code makes a comment stale, update or remove it with the code. Never knowingly leave a false comment behind.
- Preserve comments that explain non-obvious intent, constraints, workarounds, safety boundaries, or why the obvious approach is wrong.
- Add a short comment when important reasoning cannot be made obvious from the code itself. Explain why, not what the syntax already says.
- Don't reformat or rewrite unrelated code/comments during focused work.

## Preserve Useful Documentation

- Don't delete documentation just because the code now looks self-explanatory.
- Keep rationale that still explains a current constraint or decision.
- If behavior changes, update the owning documentation instead of leaving stale guidance.
- If rationale is no longer current but still historically useful, archive it rather than mixing it with current truth.
- Don't duplicate the same explanation across multiple docs. Keep one authority and link to it.

## Architecture Changes

Do not make a broad architecture change as collateral work.

If a local task exposes a larger architectural issue, surface it separately.

## Instruction Impact

When a deliberate change alters repository structure, dependencies, architecture, commands, ownership, or workflows, apply `.agents/rules/instruction-maintenance.md`.
