---
title: "Agent instructions stay true and hold only rules"
scope: "pull-request"
path: ["**/*"]
severity_min: "low"
buckets: ["docs-adrs", "maintainability"]
enabled: true
---

## Instructions

Check the pull request against `.agents/rules/instruction-maintenance.md`, especially "What Belongs in Agent Instructions". Agent instructions are `AGENTS.md` files and everything under `.agents/rules/`.

If the PR edits agent instructions, check that each edit:

- is a rule, a command, or a location an agent would get wrong without it;
- isn't a feature description, changelog, explanation of how code works, setup advice, or plan. Those go in code comments, `docs/development.md`, the commit history, or outside the repository;
- fixes a line that became false with the smallest edit, rather than adding text;
- doesn't restate a rule that another instruction file already owns.

If the diff renames, moves or removes a command, script, path, package, dependency or setting, and the PR doesn't touch any agent instruction:

- don't ask for an instruction update by default;
- ask the author to confirm, in the "Docs and rules" section, that no `AGENTS.md` or `.agents/rules/` line still names the old one;
- if "Docs and rules" says nothing changed while the diff clearly renames or removes one of these, point out the mismatch.

Never flag:

- new code that doesn't change anything an instruction states;
- renames that no instruction could mention, such as local variables or private helpers;
- test-only or styling-only changes.

For each finding, quote the line or name the renamed thing, and suggest the smallest fix.

## Examples

### Bad example

The diff renames the `bun run check` script to `bun run verify`, the PR touches no instruction files, and "Docs and rules" says "None: no command changed". `.agents/rules/verification.md` still tells agents to run `bun run check`.

### Good example

The same rename, with a one-line edit to `.agents/rules/verification.md` that swaps `bun run check` for `bun run verify`, and "Docs and rules" naming that file. No new paragraphs describing the script.
