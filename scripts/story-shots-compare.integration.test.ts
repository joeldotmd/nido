import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { comparePage, compareShotFolders } from "./story-shots-compare.js";

let root: string;
let before: string;
let after: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "nido-shots-"));
  before = path.join(root, "before");
  after = path.join(root, "after");
  await Promise.all([mkdir(before), mkdir(after)]);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function picture(folder: string, name: string, bytes: number[]) {
  await writeFile(path.join(folder, name), new Uint8Array(bytes));
}

describe("compareShotFolders", () => {
  test("finds nothing different between the same files", async () => {
    await picture(before, "a.png", [1, 2, 3]);
    await picture(after, "a.png", [1, 2, 3]);

    expect(await compareShotFolders(before, after)).toEqual({
      same: ["a.png"],
      changed: [],
      missing: [],
      added: [],
    });
  });

  test("sorts changed, missing and new pictures apart", async () => {
    await picture(before, "same.png", [1]);
    await picture(after, "same.png", [1]);
    await picture(before, "changed.png", [1, 2]);
    await picture(after, "changed.png", [1, 3]);
    await picture(before, "longer.png", [1]);
    await picture(after, "longer.png", [1, 0]);
    await picture(before, "missing.png", [1]);
    await picture(after, "new.png", [1]);

    expect(await compareShotFolders(before, after)).toEqual({
      same: ["same.png"],
      changed: ["changed.png", "longer.png"],
      missing: ["missing.png"],
      added: ["new.png"],
    });
  });

  test("leaves out files that aren't pictures, and folders", async () => {
    await writeFile(path.join(after, "compare.html"), "<p>");
    await mkdir(path.join(after, "storybook.png"));

    expect(await compareShotFolders(before, after)).toEqual({
      same: [],
      changed: [],
      missing: [],
      added: [],
    });
  });
});

describe("comparePage", () => {
  test("shows each changed pair from the page's own folder", () => {
    const page = comparePage(
      { same: [], changed: ["a&b.png"], missing: ["gone.png"], added: [] },
      after,
      before,
      after,
    );

    expect(page).toContain('<img src="../before/a&#38;b.png"');
    expect(page).toContain('<img src="a&#38;b.png"');
    expect(page).toContain("Missing from the second run (1)");
    expect(page).not.toContain("New in the second run");
  });
});
