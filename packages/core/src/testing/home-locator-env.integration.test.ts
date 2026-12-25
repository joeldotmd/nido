import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveHomePath } from "../content/nido-roots.js";
import { temporaryLocatorEnv, useTemporaryHome } from "./home-locator-env.js";

describe("useTemporaryHome", () => {
  test("saves a Home that resolveHomePath then finds", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-testing-home-"));
    try {
      const homePath = join(root, "home");
      await mkdir(join(homePath, ".nido"), { recursive: true });
      await writeFile(join(homePath, ".nido", "home.json"), "{}\n");
      const env = await useTemporaryHome(temporaryLocatorEnv(join(root, "config")), homePath);
      expect(await resolveHomePath({ env })).toBe(homePath);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("refuses an env without a config folder instead of using the real one", async () => {
    await expect(useTemporaryHome({}, "/nowhere")).rejects.toThrow(
      "useTemporaryHome needs an env from temporaryLocatorEnv.",
    );
  });
});
