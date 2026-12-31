import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { nodeFileSystem } from "../../filesystem/filesystem.js";
import type { BlockRun } from "../content-contract.js";
import { mdastParser } from "../markdown/mdast-parser.js";
import type { PageFileSystem } from "../page-edit/page-file-save.js";
import { readDocument } from "../page-edit/start-document.js";
import { textRevision } from "../page-edit/text-revision.js";
import { undoChange } from "../undo/undo.js";
import { moveBlocksToPage, type MoveBlocksOptions } from "./move-blocks.js";

const TRIP = "019a3a3f-0000-7000-8000-00000000000a";
const LISBON = "019a3a3f-0000-7000-8000-00000000000b";
const BLOCK = "019a3a3f-0000-7000-8000-000000000001";

let nest: string;

beforeEach(async () => {
  nest = await mkdtemp(join(tmpdir(), "nido-move-blocks-"));
  await mkdir(join(nest, ".nido"));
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
const page = (id: string, body: string) =>
  `---\nnido:\n  schema: nido.page.v1\n  id: ${id}\n---\n${body}`;

const top = (from: number, to = from + 1): BlockRun => ({ parent: null, from, to });

/** Moves `run` out of the page `trip` to the end of the page `lisbon`. */
async function move(run: BlockRun, fs?: PageFileSystem, target = "lisbon") {
  const text = await read("trip/page.md");
  return moveBlocksToPage(
    nest,
    { path: "trip", revision: textRevision(text, false), blocks: run, target },
    { parser: mdastParser, nestId: "n", authority: "local-api", fs },
  );
}

/** Run `before` just before the first attempt to replace `path`. */
function changing(path: string, before: () => Promise<void>, times = 1): PageFileSystem {
  let left = times;
  return {
    ...nodeFileSystem,
    async readBytes(file: string) {
      const bytes = await nodeFileSystem.readBytes(file);
      if (file === at(path) && left > 0) {
        left -= 1;
        await before();
      }
      return bytes;
    },
  };
}

describe("moving blocks to the end of another page", () => {
  test("removes the selected blocks from the source and appends them to the destination", async () => {
    await write("trip/page.md", page(TRIP, "One\n\nTwo\n\nThree\n"));
    await write("lisbon/page.md", page(LISBON, "Plan\n"));
    const outcome = await move(top(1));
    expect(await read("trip/page.md")).toBe(page(TRIP, "One\n\nThree\n"));
    expect(await read("lisbon/page.md")).toBe(page(LISBON, "Plan\n\nTwo\n"));
    expect(outcome).toEqual({
      status: "moved",
      changeId: expect.any(String),
      source: { path: "trip", revision: textRevision(await read("trip/page.md"), false) },
      targets: [{ path: "lisbon", revision: textRevision(await read("lisbon/page.md"), false) }],
      links: { updated: 0, skipped: [] },
    });
  });

  test("removes a list or quote when its last child moves", async () => {
    await write("trip/page.md", "One\n\n- a\n- b\n\n> Q\n");
    await write("lisbon/page.md", "Plan\n");
    await move({ parent: "b1", from: 0, to: 2 });
    expect(await read("trip/page.md")).toBe("One\n\n> Q\n");
    await move({ parent: "b1", from: 0, to: 1 });
    expect(await read("trip/page.md")).toBe("One\n");
    expect(await read("lisbon/page.md")).toBe("Plan\n\n- a\n- b\n\nQ\n");
  });

  test("removes unused definitions from the source and keeps shared ones", async () => {
    await write("trip/page.md", "A[^n] [m]\n\nB [m]\n\n[^n]: Note\n\n[m]: https://m.example\n");
    await write("lisbon/page.md", "Plan\n");
    await move(top(0));
    expect(await read("trip/page.md")).toBe("B [m]\n\n[m]: https://m.example\n");
    expect(await read("lisbon/page.md")).toBe(
      "Plan\n\nA[^n] [m]\n\n[^n]: Note\n\n[m]: https://m.example\n",
    );
  });
});

describe("definitions when blocks move", () => {
  beforeEach(() => write("lisbon/page.md", "Plan\n"));

  test("copies a shared footnote and moves a link definition used only by the selection", async () => {
    await write(
      "trip/page.md",
      "One[^a]\n\nTwo[^a] [b]\n\n[^a]: The note\n\n[b]: https://b.example\n",
    );
    await move(top(1, 4));
    expect(await read("trip/page.md")).toBe("One[^a]\n\n[^a]: The note\n");
    expect(await read("lisbon/page.md")).toBe(
      "Plan\n\nTwo[^a] [b]\n\n[^a]: The note\n\n[b]: https://b.example\n",
    );
  });

  test("leaves a footnote used only by the source and moves an unreferenced footnote", async () => {
    await write("trip/page.md", "One[^a]\n\nTwo\n\n[^a]: The note\n\n[^b]: Spare\n");
    await move(top(1, 4));
    expect(await read("trip/page.md")).toBe("One[^a]\n\n[^a]: The note\n");
    expect(await read("lisbon/page.md")).toBe("Plan\n\nTwo\n\n[^b]: Spare\n");
  });

  test("keeps a shared definition when a colon or parenthesis follows the remaining reference", async () => {
    for (const [first, still, definition] of [
      ["One[^1]", "Two[^1]: more", "[^1]: The note"],
      ["One[^1]", "Two[^1](see)", "[^1]: The note"],
      ["One [m]", "See [m]: it's good", "[m]: https://m.example"],
      ["One [m]", "See [map][m]: it's good", "[m]: https://m.example"],
      ["One [m]", "See [m] (or not)", "[m]: https://m.example"],
      ["One [m]", "See [map][m](or not)", "[m]: https://m.example"],
      ["One [m]", "[map][m]: it's good", "[m]: https://m.example"],
      ["One [m]", "- [m]: it's good", "[m]: https://m.example"],
      ["One [m]", "Two\n[m]: https://two.example", "[m]: https://m.example"],
      ["- [m]: it's good", "> 1. [m]: two words", "[m]: https://m.example"],
    ]) {
      await write("trip/page.md", `${first}\n\n${still}\n\n${definition}\n`);
      await write("lisbon/page.md", "Plan\n");
      expect(await move(top(0))).toMatchObject({ status: "moved" });
      expect(await read("trip/page.md")).toBe(`${still}\n\n${definition}\n`);
      expect(await read("lisbon/page.md")).toBe(`Plan\n\n${first}\n\n${definition}\n`);
    }
  });

  test("keeps the text in parentheses after a reference", async () => {
    const definitions = "[^a]: See [map][m](plan) and [b](b.md)\n\n[m]: https://m.example\n";
    await write("trip/page.md", `One[^a](2024) [map][m](see) [b](b.md)\n\nEnd\n\n${definitions}`);
    await write("lisbon/page.md", "Plan\n");
    expect(await move(top(0))).toMatchObject({ status: "moved" });
    expect(await read("lisbon/page.md")).toBe(
      `Plan\n\nOne[^a](2024) [map][m](see) [b](../trip/b.md)\n\n${definitions.replace("(b.md)", "(../trip/b.md)")}`,
    );
  });

  test("keeps all definitions used by a footnote that stays on the source page", async () => {
    const note = "[^1]: See [docs][^2]";
    const docs = "[docs]: https://docs.example";
    const two = "[^2]: Two";
    const quoted = (...lines: string[]) => lines.map((line) => `> ${line}`).join("\n>\n");
    // The definitions the footnote uses are inside the moved quote, then outside it.
    for (const [inside, outside] of [
      [[note, two, docs], []],
      [[note], [two, docs]],
    ]) {
      const quote = quoted("Move[^1]", ...inside!);
      await write("trip/page.md", `${["Stay[^1]", quote, ...outside!].join("\n\n")}\n`);
      await write("lisbon/page.md", "Plan\n");
      expect(await move(top(1))).toMatchObject({ status: "moved" });
      const left = (await read("trip/page.md")).trimEnd().split("\n\n");
      expect(left[0]).toBe("Stay[^1]");
      expect(left.slice(1).sort()).toEqual([note, two, docs].sort());
      const there = await read("lisbon/page.md");
      for (const definition of [note, two, docs]) expect(there).toContain(definition);
    }
  });

  test("preserves definition order when only definitions move", async () => {
    const definitions = "[^b]: One\n\n[^a]: Two\n\n[m]: https://m.example\n";
    await write("trip/page.md", `Stay\n\n${definitions}`);
    await move(top(1, 4));
    expect(await read("lisbon/page.md")).toBe(`Plan\n\n${definitions}`);
  });

  test("restores a footnote before the next definition with the same label", async () => {
    await write(
      "trip/page.md",
      "Stay[^1]\n\n> Move[^1]\n>\n> [^1]: First\n\nEnd\n\n[^1]: Second\n",
    );
    expect(await move(top(1))).toMatchObject({ status: "moved" });
    expect(await read("trip/page.md")).toBe("Stay[^1]\n\n[^1]: First\n\nEnd\n\n[^1]: Second\n");
  });

  test("keeps the original footnote when a moved quote defines the same label again", async () => {
    await write("trip/page.md", "[^1]: Outside\n\n> Text[^1]\n>\n> [^1]: Inside\n\nEnd\n");
    expect(await move(top(1))).toMatchObject({ status: "moved" });
    expect(await read("lisbon/page.md")).toBe(
      "Plan\n\n> Text[^1]\n>\n> [^1-2]: Inside\n\n[^1]: Outside\n",
    );
  });

  test("copies the link definition referenced by a selected footnote", async () => {
    await write("trip/page.md", "One [m]\n\n[^b]: Spare [m]\n\n[m]: https://m.example\n");
    await move(top(1));
    expect(await read("trip/page.md")).toBe("One [m]\n\n[m]: https://m.example\n");
    expect(await read("lisbon/page.md")).toBe(
      "Plan\n\n[^b]: Spare [m]\n\n[m]: https://m.example\n",
    );
  });

  test("keeps a definition when its reference spans two lines in a quote", async () => {
    const definition = "[my map]: https://m.example\n";
    await write("trip/page.md", `See [my map]\n\n> Also [my\n> map]\n\n${definition}`);
    await move(top(0));
    expect(await read("trip/page.md")).toBe(`> Also [my\n> map]\n\n${definition}`);
    await move(top(0));
    expect(await read("lisbon/page.md")).toBe(
      `Plan\n\nSee [my map]\n\n${definition}\n> Also [my\n> map]\n`,
    );
  });

  test("leaves a copy of a moved quote's definition when the source still uses it", async () => {
    await write("trip/page.md", "One [m]\n\n> Two\n>\n> [m]: https://m.example\n");
    await move(top(1));
    expect(await read("trip/page.md")).toBe("One [m]\n\n[m]: https://m.example\n");
  });

  test("keeps a definition used by a concurrent edit to the source", async () => {
    const definition = "[m]: https://m.example\n";
    await write("trip/page.md", `One [m]\n\nEnd\n\n${definition}`);
    const fs = changing("lisbon/page.md", () =>
      write("trip/page.md", `One [m]\n\nEnd, see [m]\n\n${definition}`),
    );
    expect((await move(top(0), fs)).status).toBe("moved");
    expect(await read("trip/page.md")).toBe(`End, see [m]\n\n${definition}`);
  });
});

describe("selections that can't be removed safely", () => {
  test("returns cant-remove before writing either page", async () => {
    const list = `- [ ] Hotel\n- [ ] Train\n  <!-- nido:block-id=${BLOCK} -->\n- [ ] Food\n`;
    await write("trip/page.md", list);
    await write("lisbon/page.md", "Plan\n");
    expect(await move({ parent: "b0", from: 0, to: 2 })).toEqual({ status: "cant-remove" });
    await write("trip/page.md", "One [m]\n\n[m]: https://m.example\n");
    expect(await move(top(1))).toEqual({ status: "cant-remove" });
    expect(await read("lisbon/page.md")).toBe("Plan\n");
  });
});

describe("moving nested blocks", () => {
  test("moves nested items and renumbers the remaining list", async () => {
    await write("trip/page.md", "1. a\n   - x\n   - y\n2. b\n3. c\n");
    await write("lisbon/page.md", "- p\n");
    await move({ parent: "b0.0.0", from: 0, to: 2 });
    expect(await read("trip/page.md")).toBe("1. a\n2. b\n3. c\n");
    await move({ parent: "b0", from: 0, to: 1 });
    expect(await read("trip/page.md")).toBe("1. b\n2. c\n");
    expect(await read("lisbon/page.md")).toBe("- p\n- x\n- y\n\n1. a\n");
  });

  test("keeps the remaining items in a list or refuses the move", async () => {
    for (const [text, parent] of [
      ["- Trip\n  1. Book\n  2. Pack\n  3. Go\n", "b0.0.0"],
      ["Trip\n1. Book\n2. Pack\n3. Go\n", "b1"],
      ["> Trip\n> 1. Book\n> 2. Pack\n> 3. Go\n", "b0.1"],
    ]) {
      await write("trip/page.md", text!);
      await write("lisbon/page.md", "Plan\n");
      const { status } = await move({ parent: parent!, from: 0, to: 1 });
      const { byKey } = readDocument(await read("trip/page.md"), mdastParser);
      const items = [...byKey.values()].filter(({ key }) => key.startsWith(`${parent!}.`));
      // Two items should remain after a move and all three after a refusal.
      expect(items).toHaveLength(status === "moved" ? 2 : 3);
      if (status !== "moved") {
        expect(status).toBe("cant-remove");
        expect(await read("trip/page.md")).toBe(text!);
        expect(await read("lisbon/page.md")).toBe("Plan\n");
      }
    }
  });

  test("joins two lists when the paragraph between them moves away", async () => {
    await write("trip/page.md", "- a\n\nTwo\n\n- b\n");
    await write("lisbon/page.md", "Plan\n");
    expect(await move(top(1))).toMatchObject({ status: "moved" });
    expect(await read("trip/page.md")).toBe("- a\n- b\n");
  });

  test("keeps a callout after its last block moves", async () => {
    await write("trip/page.md", "> [!NOTE] Tip\n> One\n\nEnd\n");
    await write("lisbon/page.md", "");
    await move({ parent: "b0", from: 0, to: 1 });
    expect(await read("trip/page.md")).toBe("> [!NOTE] Tip\n> \n\nEnd\n");
    expect(await read("lisbon/page.md")).toBe("One\n");
  });

  test("moves every block on a page", async () => {
    await write("trip/page.md", page(TRIP, "One\n\nTwo\n"));
    await write("lisbon/page.md", "Plan\n");
    expect((await move(top(0, 2))).status).toBe("moved");
    expect(await read("trip/page.md")).not.toContain("One");
    expect(await read("lisbon/page.md")).toBe("Plan\n\nOne\n\nTwo\n");
  });

  test("keeps Windows line breaks and a byte order mark", async () => {
    await write("trip/page.md", "One\r\n\r\nTwo\r\nmore\r\n");
    await write("lisbon/page.md", "\uFEFFPlan\r\n");
    expect((await move(top(1))).status).toBe("moved");
    expect(await read("trip/page.md")).toBe("One\r\n");
    expect(await read("lisbon/page.md")).toBe("\uFEFFPlan\r\n\r\nTwo\r\nmore\r\n");
  });
});

describe("moving blocks while a page changes", () => {
  beforeEach(async () => {
    await write("trip/page.md", "One\n\nTwo\n\nThree\n");
    await write("lisbon/page.md", "Plan\n");
  });

  test("appends after the latest edit to the destination", async () => {
    const fs = changing("lisbon/page.md", () => write("lisbon/page.md", "Plan\n\nNew\n"));
    expect((await move(top(1), fs)).status).toBe("moved");
    expect(await read("lisbon/page.md")).toBe("Plan\n\nNew\n\nTwo\n");
  });

  test("writes nothing if the source revision is already out of date", async () => {
    const run = { path: "trip", revision: textRevision("Old\n", false), blocks: top(0) };
    const options: MoveBlocksOptions = { parser: mdastParser, nestId: "n", authority: "local-api" };
    expect(await moveBlocksToPage(nest, { ...run, target: "lisbon" }, options)).toEqual({
      status: "source-changed",
    });
    expect(await read("lisbon/page.md")).toBe("Plan\n");
  });

  test("preserves a concurrent edit outside the selected blocks", async () => {
    const fs = changing("lisbon/page.md", () => write("trip/page.md", "One\n\nTwo\n\nThree!\n"));
    expect((await move(top(1), fs)).status).toBe("moved");
    expect(await read("trip/page.md")).toBe("One\n\nThree!\n");
  });

  test("keeps the edited block in the source and the original in the destination", async () => {
    const fs = changing("lisbon/page.md", () => write("trip/page.md", "One\n\nTwo!\n\nThree\n"));
    expect(await move(top(1), fs)).toMatchObject({ status: "in-both", reason: "changed" });
    expect(await read("trip/page.md")).toBe("One\n\nTwo!\n\nThree\n");
    expect(await read("lisbon/page.md")).toBe("Plan\n\nTwo\n");
  });

  test("reports in-both and keeps the saved copy if the source disappears", async () => {
    const fs = changing("lisbon/page.md", () => rm(at("trip"), { recursive: true }));
    expect(await move(top(1), fs)).toMatchObject({ status: "in-both", reason: "failed" });
    expect(await read("lisbon/page.md")).toBe("Plan\n\nTwo\n");
  });

  test("moves nothing when either page is read-only", async () => {
    await chmod(at("trip/page.md"), 0o444);
    expect(await move(top(1))).toEqual({ status: "read-only", page: "source" });
    await chmod(at("trip/page.md"), 0o644);
    await chmod(at("lisbon/page.md"), 0o444);
    expect(await move(top(1))).toEqual({ status: "read-only", page: "target" });
    expect(await read("trip/page.md")).toBe("One\n\nTwo\n\nThree\n");
    expect(await read("lisbon/page.md")).toBe("Plan\n");
  });

  test("rejects a move to the same page, a missing block range, or an unsafe append", async () => {
    expect(await move(top(1), undefined, "trip/page.md")).toEqual({ status: "same-page" });
    expect(await move(top(9))).toEqual({ status: "no-such-blocks" });
    await write("lisbon/page.md", "```\nopen\n");
    expect(await move(top(1))).toEqual({ status: "cant-add" });
    expect(await read("trip/page.md")).toBe("One\n\nTwo\n\nThree\n");
  });
});

describe("links to moved blocks", () => {
  test("updates links to a moved heading in definitions on the source page and other pages", async () => {
    const page = (path: string) =>
      `See [p][^1]\n\n> Quote\n>\n> [p]: ${path}#plan "Plan"\n\n[^1]: To [it](${path}#plan)\n`;
    await write("trip/page.md", `# Plan\n\n${page("")}`);
    await write("other/page.md", page("../trip/page.md"));
    await write("lisbon/page.md", "Lisbon\n");
    expect(await move(top(0))).toMatchObject({
      status: "moved",
      links: { updated: 2, skipped: [] },
    });
    expect(await read("trip/page.md")).toBe(page("../lisbon"));
    expect(await read("other/page.md")).toBe(page("../lisbon"));
  });

  const body = `Up [p](#plan) [[#Plan]]\n\n<!-- nido:block-id=${BLOCK} -->\n# Plan\n\nEnd [own](#plan)\n`;

  test("updates links across the Nest to point to the moved blocks", async () => {
    await write("trip/page.md", page(TRIP, body));
    await write("lisbon/page.md", page(LISBON, "[p](../trip#plan)\n"));
    await write(
      "notes.md",
      `[p](trip#plan) [b](trip/page.md#${BLOCK} "nido:${TRIP}") [[trip#Plan|P]] [t](trip) [e](trip#end)\n`,
    );
    const outcome = await move(top(1));
    expect(outcome).toMatchObject({ status: "moved", links: { updated: 3, skipped: [] } });
    expect(await read("trip/page.md")).toBe(
      page(TRIP, "Up [p](../lisbon#plan) [[lisbon#Plan]]\n\nEnd [own](../lisbon#plan)\n"),
    );
    expect(await read("lisbon/page.md")).toBe(
      page(LISBON, `[p](#plan)\n\n<!-- nido:block-id=${BLOCK} -->\n# Plan\n`),
    );
    expect(await read("notes.md")).toBe(
      `[p](lisbon#plan) [b](lisbon#${BLOCK} "nido:${LISBON}") [[lisbon#Plan|P]] [t](trip) [e](trip#end)\n`,
    );
  });

  test("uses the new anchor when the destination already has a matching heading", async () => {
    await write("trip/page.md", "# Plan\n\n[own](#plan)\n\nEnd\n");
    await write("lisbon/page.md", "# Plan\n");
    await write("notes.md", "[p](trip#plan) [l](lisbon#plan)\n");
    await move(top(0, 2));
    expect(await read("lisbon/page.md")).toBe("# Plan\n\n# Plan\n\n[own](#plan-1)\n");
    expect(await read("notes.md")).toBe("[p](lisbon#plan-1) [l](lisbon#plan)\n");
  });

  test("keeps links to identically named headings distinct when only one heading moves", async () => {
    await write("trip/page.md", "# Plan\n\n# Plan\n\n[first](#plan) [second](#plan-1)\n");
    await write("lisbon/page.md", "# Plan\n");
    await move(top(1, 3));
    expect(await read("lisbon/page.md")).toBe(
      "# Plan\n\n# Plan\n\n[first](../trip#plan) [second](#plan-1)\n",
    );
  });

  test("updates links to the remaining headings when a duplicate heading moves away", async () => {
    await write(
      "trip.md",
      "# Plan\n\n# Plan\n\n# Plan\n\n[1](#plan) [2](#plan-1) [3](#plan-2) [[#plan-1]]\n",
    );
    await write("lisbon/page.md", "[2](../trip.md#plan-1)\n");
    await write("notes.md", "[1](trip.md#plan) [2](trip.md#plan-1) [3](trip.md#plan-2)\n");
    const text = await read("trip.md");
    const answer = await moveBlocksToPage(
      nest,
      { path: "trip.md", revision: textRevision(text, false), blocks: top(0), target: "lisbon" },
      { parser: mdastParser, nestId: "n", authority: "local-api" },
    );
    expect(answer).toMatchObject({ status: "moved" });
    expect(await read("trip.md")).toBe(
      "# Plan\n\n# Plan\n\n[1](lisbon#plan) [2](#plan) [3](#plan-1) [[#plan]]\n",
    );
    expect(await read("notes.md")).toBe("[1](lisbon#plan) [2](trip.md#plan) [3](trip.md#plan-1)\n");
    expect(await read("lisbon/page.md")).toBe("[2](../trip.md#plan)\n\n# Plan\n");
    if (answer.status !== "moved" || answer.changeId === null) throw new Error("no change");
    await undoChange(nest, answer.changeId, { authority: "local-api" });
    expect(await read("trip.md")).toBe(text);
    expect(await read("lisbon/page.md")).toBe("[2](../trip.md#plan-1)\n");
    expect(await read("notes.md")).toContain("[1](trip.md#plan) [2](trip.md#plan-1)");
  });

  test("reports a page whose links couldn't be updated and leaves it unchanged", async () => {
    await write("trip/page.md", "# Plan\n\nEnd\n");
    await write("lisbon/page.md", "Hi\n");
    await write("notes.md", "[p](trip#plan)\n");
    await chmod(at("notes.md"), 0o444);
    expect(await move(top(0))).toMatchObject({
      status: "moved",
      links: { updated: 0, skipped: [{ path: "notes.md", reason: "read-only" }] },
    });
    expect(await read("notes.md")).toBe("[p](trip#plan)\n");
  });
});
