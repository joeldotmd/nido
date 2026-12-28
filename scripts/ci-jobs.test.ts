import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

// Expand the workflow matrices to catch missing or duplicate parts when jobs split.
const root = path.resolve(import.meta.dir, "..");
const read = (file: string): unknown =>
  Bun.YAML.parse(readFileSync(path.join(root, ".github/workflows", file), "utf8"));
const ci = read("ci.yml");
const macos = read("macos.yml");

const fields = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};
const items = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** List every use of `.github/actions/check` in both workflows and fill in matrix values. */
function checkRuns(): { os: string; parts: string[]; shard: string; installOnly: boolean }[] {
  return [ci, macos]
    .flatMap((workflow) => Object.values(fields(fields(workflow).jobs)))
    .flatMap((value) => {
      const job = fields(value);
      const matrix = fields(fields(job.strategy).matrix);
      const entries =
        "include" in matrix
          ? items(matrix.include).map(fields)
          : "shard" in matrix
            ? items(matrix.shard).map((shard) => ({ shard }))
            : [{}];
      const fill = (text: unknown, entry: Record<string, unknown>) =>
        String(text ?? "").replace(/\$\{\{ matrix\.(\w+) \}\}/g, (_, key: string) =>
          String(entry[key] ?? ""),
        );
      return entries.flatMap((entry) =>
        items(job.steps)
          .map(fields)
          .filter((step) => step.uses === "./.github/actions/check")
          .map((step) => {
            const inputs = fields(step.with);
            return {
              os: fill(job["runs-on"], entry),
              parts: fill(inputs.part, entry).split(" ").filter(Boolean),
              shard: fill(inputs.shard, entry),
              installOnly: fill(inputs["install-only"], entry) === "true",
            };
          }),
      );
    });
}

describe("how the CI jobs split `bun run ci`", () => {
  const runs = checkRuns().filter((run) => !run.installOnly);

  test.each(["ubuntu-latest", "windows-latest", "macos-latest"])(
    "%s runs the checks and the Web unit tests exactly once each",
    (os) => {
      const parts = runs
        .filter((run) => run.os === os)
        .flatMap((run) => run.parts)
        .filter((part) => part === "checks" || part === "web-unit");
      expect(parts.toSorted()).toEqual(["checks", "web-unit"]);
    },
  );

  test("the story tests run once, on Linux", () => {
    const stories = runs.filter((run) => run.parts.includes("stories"));
    expect(stories.map((run) => run.os)).toEqual(["ubuntu-latest"]);
  });

  test("each journey shard runs exactly once in its own Linux job", () => {
    const journeys = runs.filter((run) => run.parts.includes("journeys"));
    expect(journeys.every((run) => run.os === "ubuntu-latest" && run.parts.length === 1)).toBe(
      true,
    );
    const total = journeys.length;
    expect(total).toBeGreaterThan(0);
    expect(journeys.map((run) => run.shard).toSorted()).toEqual(
      Array.from({ length: total }, (_, index) => `${index + 1}/${total}`).toSorted(),
    );
  });
});

describe("when the macOS checks run", () => {
  const events = (workflow: unknown) => fields(fields(workflow).on);
  const jobs = Object.values(fields(fields(macos).jobs)).map(fields);

  test("the workflow listens only for pull request opens, reopens, pushes, and draft status changes", () => {
    expect(Object.keys(events(macos))).toEqual(["pull_request"]);
    expect(items(fields(events(macos).pull_request).types)).toEqual([
      "opened",
      "reopened",
      "synchronize",
      "ready_for_review",
      "converted_to_draft",
    ]);
  });

  test("both jobs keep their names and skip drafts", () => {
    expect(jobs.map((job) => job.name)).toEqual(["Check (macOS)", "Web unit tests (macOS)"]);
    for (const job of jobs) expect(job.if).toBe("${{ !github.event.pull_request.draft }}");
  });

  test("a new push or a return to draft cancels the previous macOS run", () => {
    expect(fields(macos).concurrency).toEqual({
      group: "macos-${{ github.event.pull_request.number }}",
      "cancel-in-progress": true,
    });
  });

  test("marking a pull request ready leaves the other checks alone", () => {
    // By default, `pull_request` covers opening, reopening, and pushing to a pull request.
    expect(events(ci)).toEqual({ push: { branches: ["main"] }, pull_request: null });
    expect(JSON.stringify(fields(ci).concurrency)).not.toContain("macos-");
  });

  test("the only macOS job on main saves the install cache", () => {
    const onMac = Object.values(fields(fields(ci).jobs))
      .map(fields)
      .filter((job) => String(job["runs-on"]).startsWith("macos"));
    expect(onMac.map((job) => [job.name, job.if])).toEqual([
      ["Save caches (macos-latest)", "github.event_name == 'push'"],
    ]);
    expect(JSON.stringify(onMac)).toContain('"install-only":true');
  });
});
