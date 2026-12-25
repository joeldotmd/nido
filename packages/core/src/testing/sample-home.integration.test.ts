import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { lstat, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { refreshNestCatalog } from "../content/catalog.js";
import { listItems } from "../content/listing.js";
import { buildSampleHome, type SampleHome } from "./sample-home.js";

let dir = "";
let home: SampleHome;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-sample-home-"));
  home = await buildSampleHome(dir, { variant: "full" });
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("the sample Home", () => {
  test("has two Nests in the full variant", async () => {
    expect(home.homePath).toBe(join(dir, "nido"));
    expect(home.nests.map((nest) => nest.path)).toEqual([
      join(home.homePath, "nests", "personal"),
      join(home.homePath, "nests", "work"),
    ]);
    const homeJson = await readFile(join(home.homePath, ".nido", "home.json"), "utf8");
    for (const nest of home.nests) expect(homeJson).toContain(nest.id);
  });

  test("catalogs with only the intended findings, and has every kind", async () => {
    const [personal] = home.nests;
    const { findings, index } = await refreshNestCatalog(personal!.path);

    expect(findings.map((finding) => finding.code).sort()).toEqual([
      "identity-conflict",
      "invalid-page-metadata",
    ]);
    expect(findings.find((f) => f.code === "identity-conflict")?.id).toBe(
      personal!.pageIds["resources/syntax-tour"],
    );
    expect(findings.find((f) => f.code === "invalid-page-metadata")?.path).toBe(
      "resources/broken-metadata/page.md",
    );
    expect(new Set(index.entries.map((entry) => entry.kind))).toEqual(
      new Set(["page", "container", "file", "reference", "symlink"]),
    );
    const paths = index.entries.map((entry) => entry.path);
    for (const path of [
      ".archive/old-project",
      ".DS_Store",
      ".stfolder",
      "code/app/README.md",
      "code/app/node_modules/left-pad/index.js",
      "inbox/notes.log",
      "resources/samples/sample.webm",
      "resources/samples/photo.png",
      "resources/samples/transparent.png",
      "resources/samples/three-pages.pdf",
      "resources/samples/clip.webm",
      "resources/samples/clip.vtt",
      "resources/samples/song.mp3",
      "resources/samples/.env",
    ]) {
      expect(paths).toContain(path);
    }
  });

  test("has every item kind in its listings", async () => {
    const [personal] = home.nests;
    const kinds = new Set<string>();
    for (const folder of [".", "resources", "resources/samples", "inbox"]) {
      for (const item of (await listItems(personal!.path, folder)).items) kinds.add(item.kind);
    }
    expect(kinds).toEqual(new Set(["page", "container", "file", "reference", "symlink"]));
  });

  test("uses the same IDs and times on every build", async () => {
    const other = await mkdtemp(join(tmpdir(), "nido-sample-home-"));
    try {
      const again = await buildSampleHome(other, { variant: "demo" });
      expect(again.nests).toHaveLength(1);
      expect(again.nests[0]!.id).toBe(home.nests[0]!.id);
      expect(again.nests[0]!.pageIds).toEqual(home.nests[0]!.pageIds);
      const page = join("nests", "personal", "areas", "health", "page.md");
      expect((await lstat(join(again.homePath, page))).mtime).toEqual(
        (await lstat(join(home.homePath, page))).mtime,
      );
    } finally {
      await rm(other, { recursive: true, force: true });
    }
  });

  test("adds the large folder only when asked", async () => {
    const other = await mkdtemp(join(tmpdir(), "nido-sample-home-"));
    try {
      const large = await buildSampleHome(other, {
        variant: "demo",
        largeFolder: true,
      });
      const [nest] = large.nests;
      const { index } = await refreshNestCatalog(nest!.path);
      const inFolder = index.entries.filter((e) => e.path.startsWith("resources/large-folder/"));
      expect(inFolder).toHaveLength(5_000);
    } finally {
      await rm(other, { recursive: true, force: true });
    }
    // Writing, cataloging and removing 5,000 files takes longer than the default 5s on
    // Windows.
  }, 30_000);
});
