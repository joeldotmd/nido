import { expect, test } from "bun:test";
import path from "node:path";
import { limits } from "./runner-cache.js";

// A replaced Bun cache generation is deleted after `limits.replacedBunCacheMinutes`, so no job may
// run longer than that. Raising a `timeout-minutes` in the workflow fails this test until the
// limit is raised too.
test("the Bun cache grace period outlasts every CI job's timeout", async () => {
  const workflow = path.join(import.meta.dir, "..", ".github", "workflows", "ci.yml");
  const { jobs } = Bun.YAML.parse(await Bun.file(workflow).text()) as {
    jobs: Record<string, { "timeout-minutes"?: number }>;
  };
  const timeouts = Object.entries(jobs).map(([name, job]) => {
    // A job without one runs up to GitHub's 360m default.
    expect(job["timeout-minutes"], `${name} has no timeout-minutes`).toBeNumber();
    return job["timeout-minutes"] ?? 360;
  });
  expect(limits.replacedBunCacheMinutes).toBeGreaterThan(Math.max(...timeouts));
});
