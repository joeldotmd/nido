import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { changeCollection } from "./collection-settings.js";
import { findCollectionBlocks, updateCollectionBlocks } from "./collection-blocks.js";
import { mdastParser } from "./markdown/mdast-parser.js";
import { savePageFile } from "./page-edit/page-file-save.js";
import { executeContentTransfer, planContentTransfer } from "./transfer.js";

const TASKS = `---
nido:
  schema: nido.page.v1
  collection:
    fields:
      status:
        type: status
        choices:
          - {name: Not started, group: to-do}
          - {name: Done, group: done}
    views:
      - name: This week
        layout: list
      - name: Board
        layout: board
      - name: All
        layout: table
---
# Tasks
`;

const HOME = [
  "# Home",
  "",
  '<!-- nido:collection views="This week, Board" -->',
  "[Tasks](Tasks/page.md)",
  "",
  "Between.",
  "",
  '<!-- nido:collection views="Board" -->',
  "[[Tasks]]",
  "",
  "After.",
  "",
].join("\n");

const FILES: Record<string, string> = {
  ".nido/nest.json": "{}\n",
  "Tasks/page.md": TASKS,
  "Tasks/fix-login.md": "---\nstatus: Done\n---\n",
  "Docs/page.md": TASKS.replace("# Tasks", "# Docs"),
  "home.md": HOME,
  // From a folder below, and a block on another Collection.
  "Notes/week/page.md":
    '<!-- nido:collection views="Board, All" -->\n[Tasks](../../Tasks/page.md)\n\n<!-- nido:collection views="Board" -->\n[Docs](../../Docs/page.md)\n',
  // A marker with no link under it, and a link to the Collection with no marker.
  "loose.md": '<!-- nido:collection views="Board" -->\n\n[Tasks](Tasks/page.md)\n',
};

let nest = "";

beforeEach(async () => {
  nest = await mkdtemp(join(tmpdir(), "nido-collection-blocks-"));
  for (const [path, text] of Object.entries(FILES)) {
    await mkdir(dirname(join(nest, path)), { recursive: true });
    await writeFile(join(nest, path), text);
  }
});

afterEach(async () => {
  await chmod(join(nest, "home.md"), 0o644).catch(() => undefined);
  await rm(nest, { recursive: true, force: true });
});

const read = (path: string) => readFile(join(nest, path), "utf8");
const revisionOf = (text: string) => createHash("sha256").update(text).digest("hex");

/** Each page that shows the Collection, with its blocks' views. */
async function shown(collection: string) {
  const found = await findCollectionBlocks(nest, collection);
  return found.pages.map((page) => [page.path, page.blocks.map((block) => block.views)]);
}

describe("the pages whose blocks show a Collection", () => {
  test("are found by their links, a wiki link and one from a folder below included", async () => {
    expect(await shown("Tasks")).toEqual([
      ["Notes/week/page.md", [["Board", "All"]]],
      ["home.md", [["This week", "Board"], ["Board"]]],
    ]);
    expect(await shown("Docs")).toEqual([["Notes/week/page.md", [["Board"]]]]);
    expect(await shown("Notes")).toEqual([]);
  });

  test("a file that can't be read is listed, not a reason to stop", async () => {
    await writeFile(join(nest, "bad.md"), new Uint8Array([0xff, 0xfe, 0x00]));
    const found = await findCollectionBlocks(nest, "Tasks");
    expect(found.pages.map((page) => page.path)).toEqual(["Notes/week/page.md", "home.md"]);
    expect(found.unchecked).toEqual([{ path: "bad.md", reason: "not-utf8" }]);
  });
});

describe("a view's rename or removal in the blocks that list it", () => {
  test("a rename changes each marker line that lists it, and nothing else", async () => {
    const outcome = await updateCollectionBlocks(nest, "Tasks", { rename: "Board", to: "Cards" });
    expect(outcome).toEqual({
      updated: ["Notes/week/page.md", "home.md"],
      skipped: [],
      checked: true,
    });
    expect(await read("home.md")).toBe(
      HOME.replace('views="This week, Board"', 'views="This week, Cards"').replace(
        'views="Board" -->\n[[Tasks]]',
        'views="Cards" -->\n[[Tasks]]',
      ),
    );
    // The Docs block lists its own Collection's Board, which keeps its name.
    expect(await read("Notes/week/page.md")).toBe(
      FILES["Notes/week/page.md"]!.replace('views="Board, All"', 'views="Cards, All"'),
    );
    for (const path of ["loose.md", "Tasks/page.md", "Docs/page.md"]) {
      expect(await read(path)).toBe(FILES[path]!);
    }
  });

  test("a removal leaves it out, and a block left with none shows every view", async () => {
    await updateCollectionBlocks(nest, "Tasks", { remove: "Board" });
    expect(await read("home.md")).toBe(
      HOME.replace('views="This week, Board"', 'views="This week"').replace(
        '<!-- nido:collection views="Board" -->\n[[Tasks]]',
        "<!-- nido:collection -->\n[[Tasks]]",
      ),
    );
  });

  test("each page's write runs through the given runner, as each item's does", async () => {
    const ran: string[] = [];
    const outcome = await updateCollectionBlocks(
      nest,
      "Tasks",
      { rename: "Board", to: "Cards" },
      {
        runWrite: async (path, write) => {
          ran.push(path);
          return write();
        },
      },
    );
    expect(ran).toEqual(["Notes/week/page.md", "home.md"]);
    expect(outcome.updated).toEqual(ran);
    expect(await read("home.md")).toContain('views="This week, Cards"');
  });

  test("changeCollection rewrites its own page's blocks in the same write, and names the change for the others", async () => {
    const own = TASKS.replace(
      "# Tasks\n",
      '# Tasks\n\n<!-- nido:collection views="This week, Board" -->\n[Tasks](page.md)\n\n<!-- nido:collection views="Board" -->\n[Docs](../Docs/page.md)\n',
    );
    await writeFile(join(nest, "Tasks/page.md"), own);
    const renamed = await changeCollection(nest, "Tasks", {
      revision: revisionOf(own),
      change: { kind: "rename-view", name: "Board", to: "Cards" },
    });
    const after = await read("Tasks/page.md");
    // Its own block shows Cards; the one on Docs lists Docs' own Board, which keeps its name.
    expect(after).toContain('<!-- nido:collection views="This week, Cards" -->\n[Tasks](page.md)');
    expect(after).toContain('<!-- nido:collection views="Board" -->\n[Docs](../Docs/page.md)');
    expect(renamed).toMatchObject({
      status: "saved",
      text: after,
      revision: revisionOf(after),
      blocks: { rename: "Board", to: "Cards" },
    });
    // The other pages are left for the step that runs once the Collection is let go.
    expect(await read("home.md")).toBe(HOME);
    if (renamed.status !== "saved" || renamed.blocks === null) throw new Error("not saved");
    expect(await updateCollectionBlocks(nest, "Tasks", renamed.blocks)).toEqual({
      updated: ["Notes/week/page.md", "home.md"],
      skipped: [],
      checked: true,
    });
    expect(await read("Tasks/page.md")).toBe(after);
  });

  test("changeCollection names a removal, and no change for any other", async () => {
    const removed = await changeCollection(nest, "Tasks", {
      revision: revisionOf(TASKS),
      change: { kind: "remove-view", name: "This week" },
    });
    expect(removed).toMatchObject({ status: "saved", blocks: { remove: "This week" } });
    const added = await changeCollection(nest, "Tasks", {
      revision: revisionOf(await read("Tasks/page.md")),
      change: { kind: "add-view", view: { name: "Board", layout: "board" } },
    });
    expect(added).toMatchObject({ status: "saved", blocks: null });
    const same = await changeCollection(nest, "Tasks", {
      revision: revisionOf(await read("Tasks/page.md")),
      change: { kind: "rename-view", name: "All", to: "All" },
    });
    expect(same).toMatchObject({ status: "saved", blocks: null });
    expect(await read("home.md")).toBe(HOME);
  });

  test("changeCollection runs no block page's write in its runner, so it can't wait on itself", async () => {
    const own = TASKS.replace(
      "# Tasks\n",
      '# Tasks\n\n<!-- nido:collection views="Board" -->\n[[Tasks]]\n',
    );
    await writeFile(join(nest, "Tasks/page.md"), own);
    const ran: string[] = [];
    const outcome = await changeCollection(
      nest,
      "Tasks",
      { revision: revisionOf(own), change: { kind: "rename-view", name: "Board", to: "Cards" } },
      {
        runItemWrite: async (path, write) => {
          ran.push(path);
          return write();
        },
      },
    );
    expect(outcome.status).toBe("saved");
    expect(ran).toEqual([]);
    expect(await read("Tasks/page.md")).toContain('views="Cards" -->\n[[Tasks]]');
  });

  test("says so when the Nest's pages can't be read for blocks, rather than throw", async () => {
    await rm(join(nest, ".nido"), { recursive: true });
    expect(await updateCollectionBlocks(nest, "Tasks", { remove: "Board" })).toEqual({
      updated: [],
      skipped: [],
      checked: false,
    });
    expect(await read("home.md")).toBe(HOME);
  });

  test("a link that can't be followed doesn't stop the other pages", async () => {
    const bad = [`[x](${"a".repeat(300)}/page.md)`, `[[${"b".repeat(300)}]]`, "[x](a%00b/page.md)"];
    for (const [index, link] of bad.entries()) {
      await writeFile(
        join(nest, `bad-${index}.md`),
        `<!-- nido:collection views="Board" -->\n${link}\n`,
      );
    }
    expect(await updateCollectionBlocks(nest, "Tasks", { rename: "Board", to: "Cards" })).toEqual({
      updated: ["Notes/week/page.md", "home.md"],
      skipped: [],
      checked: true,
    });
    for (const [index, link] of bad.entries()) {
      expect(await read(`bad-${index}.md`)).toBe(
        `<!-- nido:collection views="Board" -->\n${link}\n`,
      );
    }
  });

  test("the same relative link in two folders leads to each folder's own Collection", async () => {
    const block = '<!-- nido:collection views="Board" -->\n[Tasks](Tasks/page.md)\n';
    await mkdir(join(nest, "Work/Tasks"), { recursive: true });
    await writeFile(join(nest, "Work/Tasks/page.md"), TASKS);
    await writeFile(join(nest, "Work/plan.md"), block);
    await writeFile(join(nest, "plan.md"), block);
    await updateCollectionBlocks(nest, "Work/Tasks", { rename: "Board", to: "Cards" });
    expect(await read("Work/plan.md")).toBe(block.replace("Board", "Cards"));
    expect(await read("plan.md")).toBe(block);
  });

  test("a page no block of which lists the view isn't written", async () => {
    const outcome = await updateCollectionBlocks(nest, "Tasks", { rename: "All", to: "Every" });
    expect(outcome).toEqual({ updated: ["Notes/week/page.md"], skipped: [], checked: true });
    expect(await read("home.md")).toBe(HOME);
  });

  test("a read-only page is skipped, and written with writeAnyway, staying read-only", async () => {
    await chmod(join(nest, "home.md"), 0o444);
    const change = { rename: "Board", to: "Cards" };
    expect(await updateCollectionBlocks(nest, "Tasks", change)).toEqual({
      updated: ["Notes/week/page.md"],
      skipped: [{ path: "home.md", reason: "read-only" }],
      checked: true,
    });
    expect(await read("home.md")).toBe(HOME);
    const again = await updateCollectionBlocks(nest, "Tasks", change, { writeAnyway: true });
    expect(again).toEqual({ updated: ["home.md"], skipped: [], checked: true });
    expect(await read("home.md")).toContain('views="This week, Cards"');
  });
});

describe("a page with a collection block", () => {
  test("a moved Collection keeps its blocks working", async () => {
    await mkdir(join(nest, "Work"));
    const plan = await planContentTransfer("move", nest, "Tasks", nest, "Work/Tasks");
    const result = await executeContentTransfer(plan, {
      confirmed: true,
      planId: plan.id,
      authority: "local-scripted",
    });
    expect(result.status).toBe("complete");
    // The link moves as any link does; the marker line stays as it was.
    const home = await read("home.md");
    expect(home).toContain(
      '<!-- nido:collection views="This week, Board" -->\n[Tasks](Work/Tasks/page.md)',
    );
    expect(await shown("Work/Tasks")).toEqual([
      ["Notes/week/page.md", [["Board", "All"]]],
      ["home.md", [["This week", "Board"], ["Board"]]],
    ]);
    const outcome = await updateCollectionBlocks(nest, "Work/Tasks", { remove: "Board" });
    expect(outcome.updated).toEqual(["Notes/week/page.md", "home.md"]);
  });

  test("saves unchanged when another block is edited", async () => {
    const outcome = await savePageFile(
      nest,
      "home.md",
      {
        revision: revisionOf(HOME),
        edits: [
          {
            parent: null,
            from: 3,
            to: 4,
            blocks: [
              {
                kind: "new",
                data: { type: "paragraph", inline: [{ type: "text", value: "Changed." }] },
                continues: "b3",
                children: [],
              },
            ],
          },
        ],
      },
      { parser: mdastParser },
    );
    expect(outcome.status).toBe("saved");
    expect(await read("home.md")).toBe(HOME.replace("Between.", "Changed."));
  });
});
