import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSampleHome } from "../testing/sample-home.js";
import { findRegisteredNest } from "./catalog-home.js";

let root = "";
let homePath = "";

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "nido-catalog-home-"));
  ({ homePath } = await buildSampleHome(join(root, "sample"), { variant: "full" }));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("findRegisteredNest", () => {
  test("finds a Nest by its slug, in any case", async () => {
    expect((await findRegisteredNest(homePath, "work"))?.rootPath).toBe(
      join(homePath, "nests", "work"),
    );
    expect((await findRegisteredNest(homePath, "Work"))?.slug).toBe("work");
  });

  test("finds nothing for a name no Nest has", async () => {
    expect(await findRegisteredNest(homePath, "garden")).toBeNull();
  });
});
