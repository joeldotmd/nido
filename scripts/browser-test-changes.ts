// Decides whether a CI browser test job (story tests or journeys) has anything to check.
//
// The rule is a skip-list: it names the paths that can't affect a group, and any other path runs
// it. A path nobody thought of runs the tests, so a missed path costs minutes, not a broken UI.
// A pull request skips a group only when every file it changes says "skip" for that group.
//
// `bun scripts/browser-test-changes.ts <stories|journeys>` writes `run=true` or `run=false` to
// $GITHUB_OUTPUT and one line to $GITHUB_STEP_SUMMARY. It imports only Bun and Node built-ins, so
// it runs before `bun install`.
import { appendFileSync } from "node:fs";

export const browserTestGroups = ["stories", "journeys"] as const;
export type BrowserTestGroup = (typeof browserTestGroups)[number];

const groupNames: Record<BrowserTestGroup, string> = {
  stories: "story tests",
  journeys: "journeys",
};

/**
 * The Core files the story tests reach, through Web's and `@nido/ui`'s imports of `@nido/core/…`.
 * Some are bundled and some are types only; they're all kept here so the guard test doesn't have
 * to tell type-only imports apart. `browser-test-changes.test.ts` fails when Web or `@nido/ui` starts
 * to reach another Core file.
 */
export const storyCoreFiles = [
  "packages/core/src/addresses/item-address.ts",
  "packages/core/src/content/block-move/definitions.ts",
  "packages/core/src/content/block-move/leave-page.ts",
  "packages/core/src/content/block-move/new-pages.ts",
  "packages/core/src/content/block-move/selected-run.ts",
  "packages/core/src/content/block-move/taken-run.ts",
  "packages/core/src/content/page-names.ts",
  "packages/core/src/filesystem/nest-exclusions.ts",
  "packages/core/src/icons/icon-roles.ts",
  "packages/core/src/settings/setting-choices.ts",
  "packages/core/src/settings/settings-contract.ts",
  "packages/core/src/content/content-contract.ts",
  "packages/core/src/content/item-modes.ts",
  "packages/core/src/settings/settings-keys.ts",
  "packages/core/src/content/item-sort.ts",
  "packages/core/src/content/media-types.ts",
  "packages/core/src/content/move-review.ts",
  "packages/core/src/content/trash-text.ts",
  "packages/core/src/durations.ts",
  "packages/core/src/content/trash-shows.ts",
  "packages/core/src/daemon/daemon-contract.ts",
  "packages/core/src/daemon/daemon-state-labels.ts",
  // The types of a page's fields and a Collection's views.
  "packages/core/src/content/fields-contract.ts",
  "packages/core/src/content/frontmatter-edit.ts",
  "packages/core/src/content/frontmatter-flow.ts",
  "packages/core/src/content/fields/chat-fields.ts",
  "packages/core/src/content/fields/collection.ts",
  "packages/core/src/content/fields/collection-views.ts",
  "packages/core/src/content/fields/field-definitions.ts",
  "packages/core/src/content/fields/page-fields.ts",
  "packages/core/src/content/fields/read-limit.ts",
  "packages/core/src/content/fields/spelling.ts",
  "packages/core/src/content/fields/view-run.ts",
  "packages/core/src/settings/settings-evaluate.ts",
  "packages/core/src/utils/control-characters.ts",
  "packages/core/src/utils/frontmatter.ts",
  // Core's Markdown reader, which Web uses to read pasted Markdown.
  "packages/core/src/content/markdown-reader.ts",
  "packages/core/src/content/link-schemes.ts",
  "packages/core/src/content/markdown/block-id-markers.ts",
  "packages/core/src/content/markdown/colon-fence-syntax.ts",
  "packages/core/src/content/markdown/markdown-parser.ts",
  "packages/core/src/content/markdown/mdast-autolink-positions.ts",
  "packages/core/src/content/markdown/mdast-callouts.ts",
  "packages/core/src/content/markdown/mdast-inline.ts",
  "packages/core/src/content/markdown/mdast-parser.ts",
  "packages/core/src/content/markdown/mdast-positions.ts",
  "packages/core/src/content/markdown/nido-syntax.ts",
  "packages/core/src/content/markdown/wiki-link-bars.ts",
  "packages/core/src/content/markdown/wiki-link-syntax.ts",
  "packages/core/src/content/markdown/wiki-table-syntax.ts",
  "packages/core/src/content/markdown/wiki-table.ts",
  "packages/core/src/utils/id.ts",
  // Core's Page writer, which Web uses to copy a Page with its unsaved edits.
  "packages/core/src/content/container-text.ts",
  "packages/core/src/content/frontmatter-bounds.ts",
  "packages/core/src/content/link-reference.ts",
  "packages/core/src/content/page-blocks.ts",
  "packages/core/src/content/page-text.ts",
  "packages/core/src/content/page-edit/apply-page-edits.ts",
  "packages/core/src/content/page-edit/block-place.ts",
  "packages/core/src/content/page-edit/block-writer.ts",
  "packages/core/src/content/page-edit/callout-text.ts",
  "packages/core/src/content/page-edit/edit-reading.ts",
  "packages/core/src/content/page-edit/edit-region.ts",
  "packages/core/src/content/page-edit/list-items.ts",
  "packages/core/src/content/page-edit/list-numbers.ts",
  "packages/core/src/content/page-edit/markdown-style.ts",
  "packages/core/src/content/page-edit/start-document.ts",
  "packages/core/src/content/tables/kept-spacing.ts",
  "packages/core/src/content/tables/lined-up-table.ts",
  "packages/core/src/content/tables/table-edit.ts",
  "packages/core/src/content/tables/table-source.ts",
  "packages/core/src/content/tables/text-width.ts",
  "packages/core/src/content/tables/wiki-table-source.ts",
] as const;

// Nothing in Web, the API, Core or e2e/ imports these, so they reach neither group.
const skipBothPrefixes = ["apps/cli/", "apps/daemon/", "apps/mcp/", "docs/", ".agents/", ".kody/"];
const skipBothFiles = new Set([".github/pull_request_template.md"]);
// Agent rules and readmes, in any folder: no code or test reads them.
const skipBothNames = new Set(["AGENTS.md", "CLAUDE.md", "GEMINI.md", "README.md"]);

// The journeys run the real API over a sample Home that Core builds; the story tests don't.
const skipStoriesPrefixes = ["apps/api/", "packages/core/src/", "e2e/"];
const storyCoreFileSet = new Set<string>(storyCoreFiles);

function canAffect(group: BrowserTestGroup, file: string): boolean {
  if (
    skipBothFiles.has(file) ||
    skipBothNames.has(file.slice(file.lastIndexOf("/") + 1)) ||
    skipBothPrefixes.some((prefix) => file.startsWith(prefix))
  ) {
    return false;
  }
  if (group === "stories" && !storyCoreFileSet.has(file)) {
    return !skipStoriesPrefixes.some((prefix) => file.startsWith(prefix));
  }
  return true;
}

/** The changed files (with `/`, relative to the repository) that can affect `group`. */
export function filesAffecting(group: BrowserTestGroup, changedFiles: readonly string[]): string[] {
  return changedFiles.filter((file) => canAffect(group, file));
}

export type Decision = { run: boolean; reason: string };

export type ChangedFiles = { files: string[] } | { error: string };

/**
 * Whether to run `group`. Anything but a pull request runs: a push to `main` is the last line of
 * defense. So does a pull request whose changed files couldn't be read.
 */
export function decide(
  group: BrowserTestGroup,
  eventName: string | undefined,
  changed: () => ChangedFiles,
): Decision {
  const name = groupNames[group];
  if (eventName !== "pull_request") {
    return {
      run: true,
      reason: `Ran the ${name}: this run is for a ${eventName ?? "local"} event, not a pull request, so it never skips.`,
    };
  }
  const result = changed();
  if ("error" in result) {
    return { run: true, reason: `Ran the ${name}: ${result.error}` };
  }
  const affecting = filesAffecting(group, result.files);
  if (affecting.length === 0) {
    return {
      run: false,
      reason: `Skipped the ${name}: no file in this pull request can affect them.`,
    };
  }
  const more = affecting.length - 1;
  const others = more === 0 ? "" : ` and ${more} more file${more === 1 ? "" : "s"}`;
  return {
    run: true,
    reason: `Ran the ${name}: \`${affecting[0]}\`${others} can affect them.`,
  };
}

/**
 * Every file the pull request changes. On `pull_request`, `actions/checkout` checks out GitHub's
 * merge commit, whose first parent is the tip of the base branch, so `HEAD^1..HEAD` is exactly what
 * the whole pull request adds, not just its latest push. `--no-renames` lists both paths of a move.
 */
export function pullRequestFiles(cwd: string): ChangedFiles {
  const parents = Bun.spawnSync(["git", "rev-list", "--parents", "-n", "1", "HEAD"], { cwd });
  if (parents.exitCode !== 0) {
    return { error: `git couldn't read HEAD (${parents.stderr.toString().trim()}).` };
  }
  const parentCount = parents.stdout.toString().trim().split(" ").length - 1;
  if (parentCount !== 2) {
    return {
      error: `HEAD isn't a merge commit with two parents (it has ${parentCount}), so the pull request's changes are unknown.`,
    };
  }
  const diff = Bun.spawnSync(
    ["git", "diff", "--name-only", "--no-renames", "-z", "HEAD^1", "HEAD"],
    {
      cwd,
    },
  );
  if (diff.exitCode !== 0) {
    return { error: `git diff failed (${diff.stderr.toString().trim()}).` };
  }
  return { files: diff.stdout.toString().split("\0").filter(Boolean) };
}

function isGroup(name: string | undefined): name is BrowserTestGroup {
  return (browserTestGroups as readonly (string | undefined)[]).includes(name);
}

if (import.meta.main) {
  const group = process.argv[2];
  if (!isGroup(group) || process.argv.length !== 3) {
    console.error(`Unable to check group "${group ?? ""}": choose stories or journeys.`);
    process.exit(1);
  }
  const decision = decide(group, process.env.GITHUB_EVENT_NAME, () =>
    pullRequestFiles(process.cwd()),
  );
  console.log(decision.reason);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `run=${decision.run}\n`);
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${decision.reason}\n`);
  }
}
