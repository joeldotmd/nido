import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createId, NO_HOME_MESSAGE } from "@nido/core";
import {
  acquireCatalogLock,
  buildSampleHome,
  temporaryLocatorEnv,
  useTemporaryHome,
} from "@nido/core/testing";
import { configureCliColor } from "../ui/style.js";
import {
  refreshCatalogAfterLocalMutationFallback,
  runCatalogRefresh,
  runIdentifyCommand,
  type CatalogRefreshOptions,
} from "./content-catalog.js";

let root = "";
let homePath = "";
let personalPath = "";
let workPath = "";
let env: Record<string, string> = {};

// Building the full sample Home, or a first catalog of its Nests, can take over 5s on a busy
// Windows runner, where every package's tests run at once. That's what the 15s limits are for.
beforeEach(async () => {
  configureCliColor("never");
  root = await mkdtemp(join(tmpdir(), "nido-cli-catalog-"));
  const home = await buildSampleHome(join(root, "sample"), { variant: "full" });
  homePath = home.homePath;
  personalPath = home.nests[0]!.path;
  workPath = home.nests[1]!.path;
  // Every env comes from temporaryLocatorEnv, so no test reads the real config locator.
  env = await useTemporaryHome(temporaryLocatorEnv(join(root, "config")), homePath);
}, 15_000);

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function refresh(cwd: string, options: CatalogRefreshOptions = {}, refreshEnv = env) {
  const out: string[] = [];
  const err: string[] = [];
  const ok = await runCatalogRefresh({
    ...options,
    cwd,
    env: refreshEnv,
    print: (line) => out.push(line),
    printError: (line) => err.push(line),
  });
  return { ok, out, err };
}

// The Nest names, results and gaps, without the events and the sample's deliberate findings.
function summary(out: string[]): string[] {
  return out.filter(
    (line) => ["", "personal", "work"].includes(line) || line.startsWith("Catalog"),
  );
}

describe("nido catalog refresh", () => {
  // The Nest's first refresh is what it checks, so it can't move to a hook.
  test("names each problem in plain words, with its path and without its code", async () => {
    const { out } = await refresh(personalPath);
    expect(out[0]).toBe("Catalog created");
    expect(out).toContain(
      "Unable to read the metadata of `resources/broken-metadata/page.md`: its ID isn't valid.",
    );
    expect(out).toContain(
      "Unable to tell `resources/syntax-tour` and `resources/syntax-tour-copy` apart: they have the same ID (01900000-0000-7000-8000-000000000008).",
    );
    expect(out.some((line) => /^[a-z-]+: /.test(line))).toBe(false);
  }, 15_000);

  // It checks every sample Nest's first refresh, then a second one, so they can't move to a hook.
  test("outside a Nest, or with --all, refreshes every Nest under its name", async () => {
    const fromHome = await refresh(homePath);
    expect(fromHome.ok).toBe(true);
    expect(summary(fromHome.out)).toEqual([
      "personal",
      "Catalog created",
      "",
      "work",
      "Catalog created",
    ]);

    await writeFile(join(workPath, "new.txt"), "new\n");
    const { out } = await refresh(personalPath, { all: true });
    expect(summary(out)).toEqual([
      "personal",
      "Catalog refreshed: no changes",
      "",
      "work",
      "Catalog refreshed: 1 change",
    ]);
  }, 15_000);

  describe("once every Nest has a catalog", () => {
    // Every Nest's first catalog, made here so the tests' own limit covers only what they check.
    beforeEach(async () => {
      await refresh(homePath);
    }, 15_000);

    test("inside a Nest, refreshes that Nest", async () => {
      await writeFile(join(personalPath, "new.txt"), "new\n");
      await writeFile(join(workPath, "new.txt"), "new\n");

      const { ok, out } = await refresh(join(personalPath, "areas"));

      expect(ok).toBe(true);
      expect(out[0]).toBe("Catalog refreshed: 1 change");
      expect((await refresh(workPath)).out[0]).toBe("Catalog refreshed: 1 change");
    });

    test("reports the old format without moving the record or printing a refresh summary", async () => {
      const id = createId();
      await mkdir(join(personalPath, ".nido", "content", "items"), { recursive: true });
      await writeFile(
        join(personalPath, ".nido", "content", "items", `${id}.json`),
        JSON.stringify({
          schema: "nido.item-identity.v1",
          id,
          kind: "symlink",
          path: "resources/syntax-tour-link",
        }),
      );

      const { ok, out, err } = await refresh(personalPath);
      expect({ ok, out }).toEqual({ ok: false, out: [] });
      expect(err.join("\n")).toContain("old format");
      expect(await readdir(join(personalPath, ".nido", "content", "items"))).toEqual([
        `${id}.json`,
      ]);
    });

    test("says once what it did with ID records that had lost their item", async () => {
      const record = (path: string) => ({
        schema: "nido.item-identity.v1",
        id: createId(),
        kind: "reference",
        path,
        status: "active",
      });
      // An earlier move the refresh saw, with no ID to follow then.
      await rename(
        join(personalPath, "resources", "health.nido-ref"),
        join(personalPath, "moved.nido-ref"),
      );
      await refresh(personalPath);
      await mkdir(join(personalPath, ".nido", "content"), { recursive: true });
      for (const value of [
        record("resources/health.nido-ref"),
        record("gone.nido-ref"),
        record("gone-too.nido-ref"),
      ]) {
        await writeFile(
          join(personalPath, ".nido", "content", `${value.id}.json`),
          JSON.stringify(value),
        );
      }

      const { out } = await refresh(personalPath);
      expect(out.slice(0, 2)).toEqual([
        "Catalog refreshed: no changes",
        "Reconnected 1 ID to items that had moved. Marked 2 old IDs missing.",
      ]);
      const again = await refresh(personalPath);
      expect(
        again.out.some((line) => line.startsWith("Reconnected") || line.startsWith("Marked")),
      ).toBe(false);
    });

    test("with --nest, refreshes the named Nest from anywhere", async () => {
      await writeFile(join(workPath, "new.txt"), "new\n");

      const { ok, out } = await refresh(personalPath, { nest: "Work" });

      expect(ok).toBe(true);
      expect(out[0]).toBe("Catalog refreshed: 1 change");
      expect((await refresh(workPath)).out[0]).toBe("Catalog refreshed: no changes");
    });
  });

  test("explains a Nest name it can't find, both flags at once, and a missing Home", async () => {
    expect(await refresh(homePath, { nest: "garden" })).toEqual({
      ok: false,
      out: [],
      err: ['Catalog refresh failed: Unable to find a Nest named "garden".'],
    });
    expect((await refresh(personalPath, { all: true, nest: "work" })).err).toEqual([
      "Catalog refresh failed: Unable to refresh with both --all and --nest. Choose one.",
    ]);
    const noHome = temporaryLocatorEnv(join(root, "no-config"));
    expect((await refresh(root, {}, noHome)).err).toEqual([
      `Catalog refresh failed: ${NO_HOME_MESSAGE}`,
    ]);
  });
});

describe("nido identify", () => {
  async function identify(cwd: string, path: string) {
    const out: string[] = [];
    const err: string[] = [];
    const ok = await runIdentifyCommand(path, {
      cwd,
      print: (line) => out.push(line),
      printError: (line) => err.push(line),
    });
    return { ok, out, err };
  }

  // Each identify refreshes the Nest's catalog. Make the slow first one here, so the tests' own
  // limit covers only what they check.
  beforeEach(async () => {
    await refresh(personalPath);
  }, 15_000);

  test("gives an item an ID once, from a path relative to where it runs", async () => {
    const first = await identify(join(personalPath, "inbox"), "quick-note.md");
    expect(first.ok).toBe(true);
    expect(first.err).toEqual([]);
    expect(first.out[0]).toBe("Identified: inbox/quick-note.md");
    expect(first.out[1]).toMatch(/^ID: \S+$/);

    const again = await identify(personalPath, "inbox/quick-note.md");
    expect(again.out[0]).toBe("Already identified: inbox/quick-note.md");
    expect(again.out[1]).toBe(first.out[1]);
  });

  // The test holds the catalog lock until the refresh gives up after 5s. The 15s limit leaves time
  // for the rest of the test.
  test("saves the page ID while the catalog is busy and returns the same ID on the next run", async () => {
    const release = await acquireCatalogLock(personalPath);
    const first = await identify(personalPath, "inbox/quick-note.md").finally(release);

    expect({ ok: first.ok, err: first.err }).toEqual({ ok: true, err: [] });
    expect(first.out[0]).toBe("Identified: inbox/quick-note.md");
    const again = await identify(personalPath, "inbox/quick-note.md");
    expect(again.out).toEqual(["Already identified: inbox/quick-note.md", ...first.out.slice(1)]);
  }, 15_000);

  test("says why when the path isn't in a Nest", async () => {
    const { ok, out, err } = await identify(root, "anything.md");
    expect(ok).toBe(false);
    expect(out).toEqual([]);
    expect(err).toEqual(["Identify failed: Current path is not inside a registered Nido Nest"]);
  });
});

// The test holds the catalog lock until the refresh gives up after 5s. The 15s limit leaves time for
// the rest of the test.
test("the refresh after a save tolerates a busy catalog and the next refresh finds the file", async () => {
  await refresh(personalPath);
  await writeFile(join(personalPath, "new.txt"), "new\n");
  const release = await acquireCatalogLock(personalPath);
  await refreshCatalogAfterLocalMutationFallback({ cwd: personalPath }).finally(release);

  // The next refresh should find the file it missed while the catalog was locked.
  expect((await refresh(personalPath)).out[0]).toBe("Catalog refreshed: 1 change");
}, 15_000);
