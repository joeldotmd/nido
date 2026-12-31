import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { nodeFileSystem } from "../../filesystem/filesystem.js";
import type { BlockRun, NewPagesChoice } from "../content-contract.js";
import { mdastParser } from "../markdown/mdast-parser.js";
import type { PageFileSystem } from "../page-edit/page-file-save.js";
import { textRevision } from "../page-edit/text-revision.js";
import { canLockFolders } from "../../testing/unreadable-folder.js";
import { parseFrontmatter } from "../../utils/frontmatter.js";
import { moveBlocksToFolder } from "./move-to-folder.js";

const BLOCK = "019a3a3f-0000-7000-8000-000000000001";

let nest: string;

beforeEach(async () => {
  nest = await mkdtemp(join(tmpdir(), "nido-move-to-folder-"));
  await mkdir(join(nest, ".nido"));
  await mkdir(join(nest, "tasks"));
});
afterEach(async () => {
  await rm(nest, { recursive: true, force: true });
});

const at = (path: string) => join(nest, ...path.split("/"));
const read = (path: string) => readFile(at(path), "utf8");
async function write(path: string, text: string) {
  await mkdir(dirname(at(path)), { recursive: true });
  await writeFile(at(path), text);
}

/** A new page's frontmatter data and its text. */
async function made(name: string) {
  const { data, content } = parseFrontmatter(await read(`tasks/${name}/page.md`));
  return { title: data.title, status: data.status, text: content };
}

async function move(
  blocks: BlockRun,
  newPages: NewPagesChoice = "one",
  folder = "tasks",
  fs?: PageFileSystem,
) {
  const text = await read("trip/page.md");
  return moveBlocksToFolder(
    nest,
    { path: "trip", revision: textRevision(text, false), blocks, folder, newPages },
    { parser: mdastParser, nestId: "n", authority: "local-api", fs },
  );
}

const top = (from: number, to = from + 1): BlockRun => ({ parent: null, from, to });
const items: BlockRun = { parent: "b0", from: 0, to: 2 };

describe("moving blocks into a folder", () => {
  test("creates a page from a block and removes the block from the source", async () => {
    await write("trip/page.md", "Hotel\\\n![m](map.png) [h](#costs)\n\n# Costs\n");
    await write("trip/map.png", "");
    const answer = await move(top(0));
    expect(await made("hotel")).toEqual({
      title: "Hotel",
      status: undefined,
      text: "![m](../../trip/map.png) [h](../../trip#costs)\n",
    });
    expect(await read("trip/page.md")).toBe("# Costs\n");
    const hotel = await read("tasks/hotel/page.md");
    expect(answer).toEqual({
      status: "moved",
      changeId: expect.any(String),
      source: { path: "trip", revision: textRevision("# Costs\n", false) },
      targets: [{ path: "tasks/hotel", revision: textRevision(hotel, false) }],
      links: { updated: 0, skipped: [] },
    });
  });

  test("creates separate pages even when two blocks have the same title", async () => {
    await write("trip/page.md", "- Hotel\n- Hotel\n- Food\n");
    const answer = await move(items, "each");
    expect(answer).toMatchObject({
      targets: [{ path: "tasks/hotel" }, { path: "tasks/hotel-2" }],
    });
    expect(await read("trip/page.md")).toBe("- Food\n");
  });

  test("uses Untitled when the block has no usable title", async () => {
    await write("trip/page.md", "***\n\nEnd\n");
    await move(top(0));
    expect(await made("untitled")).toMatchObject({ title: "Untitled", text: "***\n" });
  });

  test("assigns the first Done choice to a checked to-do in a Collection", async () => {
    const collection = (choices: string) =>
      `---\nnido:\n  schema: nido.page.v1\n  id: ${BLOCK}\n  collection:\n    fields:\n      status:\n        type: status\n        choices:\n${choices}---\n`;
    const choice = (name: string, group: string) =>
      `          - {name: ${name}, group: ${group}}\n`;
    await write(
      "tasks/page.md",
      collection(choice("Next", "to-do") + choice("Finished", "done") + choice("Closed", "done")),
    );
    await write("trip/page.md", "- [x] Hotel\n- [ ] Train\n");
    await move(items, "each");
    expect((await made("hotel")).status).toBe("Finished");
    expect((await made("train")).status).toBeUndefined();
  });

  test("links to the page when a block becomes its title and to the block otherwise", async () => {
    await write(
      "trip/page.md",
      `<!-- nido:block-id=${BLOCK} -->\n# Costs\n\n## Food\n\n[c](#costs)\n\nEnd [f](#food)\n`,
    );
    await write("notes.md", `[c](trip#costs) [b](trip#${BLOCK}) [[trip#Costs]] [f](trip#food)\n`);
    await move(top(0, 3));
    expect(await made("costs")).toMatchObject({ title: "Costs", text: "## Food\n\n[c](.)\n" });
    expect(await read("notes.md")).toBe(
      "[c](tasks/costs) [b](tasks/costs) [[tasks/costs]] [f](tasks/costs#food)\n",
    );
    expect(await read("trip/page.md")).toBe("End [f](../tasks/costs#food)\n");
  });

  test("preserves link and image destinations defined below the selected text", async () => {
    const lines: [string, string, string, string][] = [
      ["![Map of the city][map]", "map", "untitled", "Untitled"],
      ["Hotel ![][map]", "map", "hotel", "Hotel"],
      ["See [the [old] map][map]", "map", "see-the-[old]-map", "See the [old] map"],
      ["Bus [my  map]", "my map", "bus-my-map", "Bus my map"],
      ["Tram [text][my\nmap]", "my map", "tram-text", "Tram text"],
    ];
    for (const [line, label, name, title] of lines) {
      const definition = `[${label}]: https://m.example\n`;
      await write("trip/page.md", `${line}\n\nEnd\n\n${definition}`);
      await move(top(0));
      expect(await made(name)).toMatchObject({ title, text: `${line}\n\n${definition}` });
      expect(await read("trip/page.md")).toBe("End\n");
    }
  });

  test("skips separate pages for definitions when creating one page per block", async () => {
    await write("trip/page.md", "One [m]\n\nTwo [m]\n\n[m]: https://m.example\n");
    expect(await move(top(0, 3), "each")).toMatchObject({ status: "moved" });
    expect((await readdir(at("tasks"))).sort()).toEqual(["one-m", "two-m"]);
    expect(await made("one-m")).toMatchObject({ text: "One [m]\n\n[m]: https://m.example\n" });
    expect(await read("trip/page.md")).not.toContain("https");
  });

  test("updates links between blocks moved to separate pages", async () => {
    await write("trip/page.md", "# One\n\nSee [one](#one)\n");
    await move(top(0, 2), "each");
    expect(await made("see-one")).toMatchObject({ text: "See [one](../one)\n" });
  });
});

describe("failures while creating pages or updating the source", () => {
  beforeEach(() => write("trip/page.md", "- Hotel\n- Train\n- Food\n"));

  test("keeps the new pages and preserves concurrent edits to the source blocks", async () => {
    let changed = false;
    const fs: PageFileSystem = {
      ...nodeFileSystem,
      async readBytes(path: string) {
        if (path === at("trip/page.md") && !changed) {
          changed = true;
          await write("trip/page.md", "- Hotel!\n- Train\n- Food\n");
        }
        return nodeFileSystem.readBytes(path);
      },
    };
    const answer = await move(items, "each", "tasks", fs);
    expect(answer).toMatchObject({ status: "in-both", reason: "changed" });
    expect(await read("trip/page.md")).toBe("- Hotel!\n- Train\n- Food\n");
    expect((await readdir(at("tasks"))).sort()).toEqual(["hotel", "train"]);
  });

  test("moves an underscore to an Untitled page when the folder name separator is an underscore", async () => {
    const text = "\\_\n\nEnd\n";
    await write("trip/page.md", text);
    const answer = await moveBlocksToFolder(
      nest,
      {
        path: "trip",
        revision: textRevision(text, false),
        blocks: top(0),
        folder: "tasks",
        newPages: "one",
      },
      {
        parser: mdastParser,
        nestId: "n",
        authority: "local-api",
        naming: { separator: "_", lowercase: true },
      },
    );
    expect(answer).toMatchObject({ status: "moved", targets: [{ path: "tasks/untitled" }] });
    expect((await made("untitled")).text).toBe("\\_\n");
  });

  test("leaves the source unchanged if the folder is missing or unwritable", async () => {
    await expect(move(items, "each", "missing")).rejects.toThrow("doesn't exist");
    await expect(move(items, "each", ".nido")).rejects.toThrow();
    if (canLockFolders) {
      await chmod(at("tasks"), 0o555);
      await expect(move(items, "each")).rejects.toThrow("permissions");
      await chmod(at("tasks"), 0o755);
    }
    expect(await read("trip/page.md")).toBe("- Hotel\n- Train\n- Food\n");
    expect(await readdir(at("tasks"))).toEqual([]);
  });

  test("removes earlier pages if creating a later page fails", async () => {
    const mkdirExclusive = nodeFileSystem.mkdirExclusive.bind(nodeFileSystem);
    nodeFileSystem.mkdirExclusive = async (path) => {
      if (path.endsWith("train")) throw Object.assign(new Error("full"), { code: "ENOSPC" });
      return mkdirExclusive(path);
    };
    try {
      await expect(move(items, "each")).rejects.toThrow();
    } finally {
      nodeFileSystem.mkdirExclusive = mkdirExclusive;
    }
    expect(await readdir(at("tasks"))).toEqual([]);
    expect(await read("trip/page.md")).toBe("- Hotel\n- Train\n- Food\n");
  });
});
