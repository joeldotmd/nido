import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

// Expand the workflow matrices to catch missing or duplicate parts when jobs split.
const root = path.resolve(import.meta.dir, "..");
const workflow: unknown = Bun.YAML.parse(
  readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8"),
);

const fields = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};
const items = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** Each run of `.github/actions/check` the workflow makes, with the matrix values filled in. */
function checkRuns(): { os: string; parts: string[]; shard: string; installOnly: boolean }[] {
  return Object.values(fields(fields(workflow).jobs)).flatMap((value) => {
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
