import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";

const TEST_LEVELS = ["unit", "integration", "end-to-end"] as const;

export type TestLevel = (typeof TEST_LEVELS)[number];

export type TestFile = { path: string; source: string };

/** Each level's share of all tests, in whole percent. */
const TARGET_BANDS: Record<TestLevel, { min: number; max: number }> = {
  unit: { min: 60, max: 80 },
  integration: { min: 15, max: 30 },
  "end-to-end": { min: 5, max: 15 },
};

// One match per test: `it(`, `test(`, `test.skipIf(...)(`, and a whole `.each(` table. A
// `regex.test(` call isn't a test.
const TEST_CALL = /(?<![.\w])(?:it|test)\(|\.(?:each|skipIf)\(/g;

/** The level a file's name declares, or undefined when it isn't a test file. */
export function testLevel(path: string): TestLevel | undefined {
  if (/(^|\/)e2e\/.*\.e2e\.ts$/.test(path)) return "end-to-end";
  if (/\.integration\.test\.tsx?$/.test(path)) return "integration";
  if (/\.test\.tsx?$/.test(path)) return "unit";
  return undefined;
}

export function countTests(files: TestFile[]): Record<TestLevel, number> {
  const counts: Record<TestLevel, number> = { unit: 0, integration: 0, "end-to-end": 0 };
  for (const file of files) {
    const level = testLevel(file.path);
    if (level) counts[level] += file.source.match(TEST_CALL)?.length ?? 0;
  }
  return counts;
}

function band(level: TestLevel): string {
  return `${TARGET_BANDS[level].min}–${TARGET_BANDS[level].max}%`;
}

/** The split line, then one warning per level outside its band. */
export function formatTestSplit(counts: Record<TestLevel, number>): string[] {
  const total = TEST_LEVELS.reduce((sum, level) => sum + counts[level], 0);
  const percent = (level: TestLevel) =>
    total === 0 ? 0 : Math.round((counts[level] / total) * 100);
  const split = TEST_LEVELS.map((level) => `${level} ${percent(level)}% (${counts[level]})`).join(
    " · ",
  );
  const bands = TEST_LEVELS.map((level) => `${level} ${band(level)}`).join(", ");
  const lines = [`Tests by level: ${split}. Target band: ${bands}.`];
  for (const level of TEST_LEVELS) {
    const share = percent(level);
    const { min, max } = TARGET_BANDS[level];
    if (share >= min && share <= max) continue;
    const side = share < min ? "below" : "above";
    lines.push(
      `Warning: ${level} is ${share}%, ${side} the ${band(level)} band. Explain why in your report and what you'll do.`,
    );
  }
  return lines;
}

async function trackedAndNewFiles(): Promise<string[]> {
  const git = Bun.spawn(["git", "ls-files", "--cached", "--others", "--exclude-standard"], {
    stdout: "pipe",
  });
  const output = await new Response(git.stdout).text();
  if ((await git.exited) !== 0) throw new Error("git ls-files failed");
  // A file deleted but not yet staged is still listed, so check it exists.
  return output.split("\n").filter((path) => testLevel(path) !== undefined && existsSync(path));
}

if (import.meta.main) {
  const paths = await trackedAndNewFiles();
  const files = await Promise.all(
    paths.map(async (path) => ({ path, source: await readFile(path, "utf8") })),
  );
  for (const line of formatTestSplit(countTests(files))) console.log(line);
}
