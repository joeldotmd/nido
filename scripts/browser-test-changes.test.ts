import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  type BrowserTestGroup,
  type ChangedFiles,
  decide,
  filesAffecting,
  storyCoreFiles,
} from "./browser-test-changes.js";

const root = path.resolve(import.meta.dir, "..");

function groupsFor(files: string[]): BrowserTestGroup[] {
  return (["stories", "journeys"] as const).filter(
    (group) => filesAffecting(group, files).length > 0,
  );
}

describe("which browser test groups a changed path can affect", () => {
  const cases: [string, BrowserTestGroup[]][] = [
    ["apps/cli/src/index.ts", []],
    ["apps/daemon/src/service.ts", []],
    ["apps/mcp/src/index.ts", []],
    ["docs/architecture.md", []],
    [".agents/rules/testing.md", []],
    [".kody/rules/pr-description.md", []],
    ["README.md", []],
    ["AGENTS.md", []],
    ["CLAUDE.md", []],
    ["GEMINI.md", []],
    [".github/pull_request_template.md", []],
    ["apps/api/src/index.ts", ["journeys"]],
    ["packages/core/src/content/read.ts", ["journeys"]],
    ["packages/core/src/templates/page.md", ["journeys"]],
    ["e2e/journeys/browse.e2e.ts", ["journeys"]],
    ["packages/core/src/icons/icon-roles.ts", ["stories", "journeys"]],
    ["packages/core/src/content/media-types.ts", ["stories", "journeys"]],
    ["packages/core/package.json", ["stories", "journeys"]],
    ["packages/core/tsconfig.json", ["stories", "journeys"]],
    ["apps/web/src/App.tsx", ["stories", "journeys"]],
    ["apps/web/AGENTS.md", []],
    ["apps/web/src/components/nido/page/README.md", []],
    ["packages/ui/src/style-templates/README.md", []],
    ["packages/chats/src/testing/fixtures/claude-code/README.md", []],
    ["apps/web/src/notes.md", ["stories", "journeys"]],
    ["apps/web/README.md.ts", ["stories", "journeys"]],
    ["package.json", ["stories", "journeys"]],
    ["bun.lock", ["stories", "journeys"]],
    ["tsconfig.json", ["stories", "journeys"]],
    [".github/workflows/ci.yml", ["stories", "journeys"]],
    [".github/actions/check/action.yml", ["stories", "journeys"]],
    ["scripts/ci.ts", ["stories", "journeys"]],
    [".husky/pre-commit", ["stories", "journeys"]],
    [".prettierrc", ["stories", "journeys"]],
    ["a-new-folder/file.ts", ["stories", "journeys"]],
    ["docs", ["stories", "journeys"]],
    ["apps/cli", ["stories", "journeys"]],
  ];

  test.each(cases)("%s", (file, groups) => {
    expect(groupsFor([file])).toEqual(groups);
  });

  test("an empty change skips both groups", () => {
    expect(groupsFor([])).toEqual([]);
  });

  test("a group runs when any one file can affect it", () => {
    expect(groupsFor(["README.md", "apps/api/src/index.ts"])).toEqual(["journeys"]);
    expect(groupsFor(["apps/cli/src/index.ts", "apps/web/src/App.tsx"])).toEqual([
      "stories",
      "journeys",
    ]);
  });
});

describe("what a pull request runs", () => {
  const changes =
    (...files: string[]) =>
    (): ChangedFiles => ({ files });

  test("a docs-only pull request skips both groups, saying why", () => {
    expect(decide("stories", "pull_request", changes("README.md"))).toEqual({
      run: false,
      reason: "Skipped the story tests: no file in this pull request can affect them.",
    });
    expect(decide("journeys", "pull_request", changes("README.md")).run).toBe(false);
  });

  test("a Core-only pull request skips the story tests and runs the journeys", () => {
    const files = changes("README.md", "packages/core/src/content/read.ts");
    expect(decide("stories", "pull_request", files).run).toBe(false);
    expect(decide("journeys", "pull_request", files)).toEqual({
      run: true,
      reason: "Ran the journeys: `packages/core/src/content/read.ts` can affect them.",
    });
  });

  test("a change to icon-roles.ts runs both groups", () => {
    const files = changes(
      "README.md",
      "packages/core/src/content/read.ts",
      "packages/core/src/icons/icon-roles.ts",
    );
    expect(decide("stories", "pull_request", files)).toEqual({
      run: true,
      reason: "Ran the story tests: `packages/core/src/icons/icon-roles.ts` can affect them.",
    });
    expect(decide("journeys", "pull_request", files)).toEqual({
      run: true,
      reason:
        "Ran the journeys: `packages/core/src/content/read.ts` and 1 more file can affect them.",
    });
  });

  test("a Web change runs both groups", () => {
    const files = changes("apps/web/src/App.tsx", "apps/web/src/App.stories.tsx");
    expect(decide("stories", "pull_request", files)).toEqual({
      run: true,
      reason: "Ran the story tests: `apps/web/src/App.tsx` and 1 more file can affect them.",
    });
    expect(decide("journeys", "pull_request", files).run).toBe(true);
  });

  test("a push or a local run never skips", () => {
    const neverRead = (): ChangedFiles => {
      throw new Error("a push must not read the changed files");
    };
    expect(decide("stories", "push", neverRead)).toEqual({
      run: true,
      reason:
        "Ran the story tests: this run is for a push event, not a pull request, so it never skips.",
    });
    expect(decide("journeys", undefined, neverRead).run).toBe(true);
  });

  test("a pull request whose changes can't be read runs, saying why", () => {
    expect(decide("stories", "pull_request", () => ({ error: "git failed." }))).toEqual({
      run: true,
      reason: "Ran the story tests: git failed.",
    });
  });
});

// Reads `from "…"`, `import "…"` and `import("…")`, so type-only imports count too. A false match
// only makes the set bigger, so the guards fail safe.
const specifierPattern = /(?:\bfrom|\bimport)\s*\(?\s*["']([^"']+)["']/g;
const importSpecifiers = (source: string) =>
  [...source.matchAll(specifierPattern)].map((match) => match[1] as string);

function sourceFiles(directory: string, { skipTests = false } = {}): string[] {
  const glob = new Bun.Glob("**/*.{ts,tsx,js,mjs}");
  return [...glob.scanSync({ cwd: path.join(root, directory), dot: true })]
    .map((file) => file.split(path.sep).join("/"))
    .filter((file) => !/(^|\/)(node_modules|dist|storybook-static)\//.test(file))
    .filter((file) => !(skipTests && /\.test\.tsx?$/.test(file)))
    .map((file) => `${directory}/${file}`);
}

/** The repository file a relative import from `fromFile` loads, or undefined if none matches. */
function resolveRelative(fromFile: string, specifier: string): string | undefined {
  const base = path.posix.join(path.posix.dirname(fromFile), specifier);
  const candidates = [base.replace(/\.js$/, ".ts"), base.replace(/\.js$/, ".tsx"), base];
  candidates.push(`${base}.ts`, `${base}.tsx`, `${base}/index.ts`);
  return candidates.find((candidate) => existsSync(path.join(root, candidate)));
}

describe("guards that keep the skip-list honest", () => {
  test("the story tests reach exactly the listed Core files", () => {
    const coreExports: Record<string, string> = JSON.parse(
      readFileSync(path.join(root, "packages/core/package.json"), "utf8"),
    ).exports;
    // Unit test files never run in the story tests, and the boundary tests quote forbidden imports
    // as examples. The story tests also run `@nido/ui`, which Web imports.
    const webFiles = ["apps/web", "packages/ui"].flatMap((directory) =>
      sourceFiles(directory, { skipTests: true }),
    );
    const pending: string[] = [];
    for (const file of webFiles) {
      for (const specifier of importSpecifiers(readFileSync(path.join(root, file), "utf8"))) {
        if (specifier !== "@nido/core" && !specifier.startsWith("@nido/core/")) continue;
        const entry = specifier === "@nido/core" ? "." : `.${specifier.slice("@nido/core".length)}`;
        const target = coreExports[entry];
        if (!target) throw new Error(`${file} imports ${specifier}, which Core doesn't export.`);
        pending.push(path.posix.join("packages/core", target));
      }
    }
    const reached = new Set<string>();
    while (pending.length > 0) {
      const file = pending.pop() as string;
      if (reached.has(file)) continue;
      reached.add(file);
      for (const specifier of importSpecifiers(readFileSync(path.join(root, file), "utf8"))) {
        if (!specifier.startsWith(".")) continue;
        const target = resolveRelative(file, specifier);
        if (!target) throw new Error(`${file} imports ${specifier}, which doesn't exist.`);
        pending.push(target);
      }
    }
    // If this fails, Web reaches a different set of Core files: update `storyCoreFiles` in
    // scripts/browser-test-changes.ts to match.
    expect([...reached].sort()).toEqual([...storyCoreFiles].sort());
  });

  test("nothing the browser tests run imports the CLI, daemon or MCP app", () => {
    const forbiddenPackage = /^@nido\/(cli|daemon|mcp)(\/|$)/;
    const forbiddenFolder = /^apps\/(cli|daemon|mcp)(\/|$)/;
    const offenders: string[] = [];
    for (const directory of ["apps/api", "apps/web", "packages/core", "packages/ui", "e2e"]) {
      for (const file of sourceFiles(directory)) {
        for (const specifier of importSpecifiers(readFileSync(path.join(root, file), "utf8"))) {
          const relativeTarget = specifier.startsWith(".")
            ? path.posix.join(path.posix.dirname(file), specifier)
            : "";
          if (forbiddenPackage.test(specifier) || forbiddenFolder.test(relativeTarget)) {
            offenders.push(`${file} imports ${specifier}`);
          }
        }
      }
    }
    expect(offenders).toEqual([]);

    const allowedWorkspaces: Record<string, string[]> = {
      "apps/api": ["@nido/chats", "@nido/core"],
      "apps/web": ["@nido/chats", "@nido/core", "@nido/ui"],
      "packages/chats": ["@nido/core", "@nido/ui"],
      "packages/core": [],
      "packages/ui": ["@nido/core"],
    };
    for (const [workspace, allowed] of Object.entries(allowedWorkspaces)) {
      const manifest = JSON.parse(readFileSync(path.join(root, workspace, "package.json"), "utf8"));
      const dependencies = { ...manifest.dependencies, ...manifest.devDependencies };
      const workspaceDependencies = Object.keys(dependencies).filter((name) =>
        String(dependencies[name]).startsWith("workspace:"),
      );
      expect({ workspace, workspaceDependencies }).toEqual({
        workspace,
        workspaceDependencies: allowed,
      });
    }
  });
});

function objectIn(value: unknown, name: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${name} in ci.yml isn't a mapping.`);
  }
  return Object.fromEntries(Object.entries(value));
}

// Filtering separately lets GitHub skip Story tests or the journey shards without allocating
// runners for them.
describe("how ci.yml runs the browser tests", () => {
  const workflow: unknown = Bun.YAML.parse(
    readFileSync(path.join(root, ".github", "workflows", "ci.yml"), "utf8"),
  );
  const jobs = objectIn(objectIn(workflow, "The workflow").jobs, "jobs");
  const job = (id: string) => objectIn(jobs[id], `jobs.${id}`);

  test("a separate Ubuntu job checks whether the pull request can affect each group", () => {
    const changes = job("browser-changes");
    const steps = JSON.stringify(changes.steps);
    expect(steps).toContain("bun scripts/browser-test-changes.ts stories");
    expect(steps).toContain("bun scripts/browser-test-changes.ts journeys");
    expect(changes.outputs).toEqual({
      stories: "${{ steps.stories.outputs.run }}",
      journeys: "${{ steps.journeys.outputs.run }}",
    });
    expect(changes["runs-on"]).toBe("ubuntu-latest");
    expect(String(changes.if)).toContain("github.event_name == 'pull_request'");
  });

  test.each(["stories", "journeys"])(
    "GitHub skips the %s job when the filter returns false",
    (group) => {
      const browserJob = job(group);
      expect(browserJob.needs).toEqual(["tested", "browser-changes"]);
      expect(String(browserJob.if)).toContain(`needs.browser-changes.outputs.${group} != 'false'`);
      expect(JSON.stringify(browserJob.steps)).not.toContain("browser-test-changes");
    },
  );
});
