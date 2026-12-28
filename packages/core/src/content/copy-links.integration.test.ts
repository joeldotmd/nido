import { afterEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { writeGitRepository } from "../testing/git-repository.js";
import { createId } from "../utils/id.js";
import { findBrokenLinks } from "./broken-links.js";
import { saveItemIdentityRecord } from "./item-identity-records.js";
import { createNidoPageDocument, readNidoPageMetadata } from "./page-metadata.js";
import { moveReview } from "./move-review.js";
import { executeContentTransfer, planContentTransfer, recoverContentTransfer } from "./transfer.js";

const nests: string[] = [];

/** A Nest holding `files`, by path. */
async function nestWith(files: Record<string, string>): Promise<string> {
  const nest = await mkdtemp(join(tmpdir(), "nido-copy-links-"));
  nests.push(nest);
  await mkdir(join(nest, ".nido"));
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(nest, path, ".."), { recursive: true });
    await writeFile(join(nest, path), text);
  }
  return nest;
}

/** Gives the item at `path` an ID, kept in a record, so a link can find it by name. */
function record(nest: string, path: string) {
  return saveItemIdentityRecord(nest, {
    schema: "nido.item-identity.v1",
    id: createId(),
    kind: "page",
    path,
    status: "active",
  });
}

/** The Nest's broken links, as `nido links --broken` finds them. */
async function linkTargetsOf(nest: string) {
  return {
    broken: (await findBrokenLinks(nest)).links.map((link) => `${link.path}: ${link.link}`),
  };
}

afterEach(async () => {
  await Promise.all(nests.splice(0).map((nest) => rm(nest, { recursive: true, force: true })));
});

const read = (nest: string, path: string) => readFile(join(nest, path), "utf8");
const approve = (plan: { id: string }) => ({
  confirmed: true as const,
  planId: plan.id,
  authority: "local-api" as const,
});

async function copy(nest: string, from: string, to: string, options = {}) {
  const plan = await planContentTransfer("copy", nest, from, nest, to, options);
  expect(plan.conflicts).toEqual([]);
  const result = await executeContentTransfer(plan, approve(plan));
  expect(result).toMatchObject({ status: "complete" });
  return { plan, result };
}

describe("a copy's links", () => {
  test("a copied file's relative links reach what the original's reach", async () => {
    const nest = await nestWith({
      "inbox/notes.md": "![Chart](chart.png) and [plan](/plan.md)\n",
      "inbox/chart.png": "png",
      "plan.md": "# Plan\n",
      "archive/.keep": "",
    });

    const { plan, result } = await copy(nest, "inbox/notes.md", "archive/notes.md");

    expect(await read(nest, "archive/notes.md")).toBe(
      "![Chart](../inbox/chart.png) and [plan](/plan.md)\n",
    );
    expect(await read(nest, "inbox/notes.md")).toBe("![Chart](chart.png) and [plan](/plan.md)\n");
    expect(moveReview(plan).links).toBe("1 to update in 1 file: 1 copied");
    expect(result).toMatchObject({ links: { edited: [{ editPath: "archive/notes.md" }] } });
  });

  test("links between copied files lead to the copies, however they're written", async () => {
    const nest = await nestWith({
      "projects/a/page.md": "[[projects/a/x]], [x](x.md), [[x]], [[deep]] and [[other]]\n",
      "projects/a/x.md": "# X\n",
      "projects/a/sub/deep.md": "# Deep\n",
      "projects/other.md": "[[projects/a/x]]\n",
    });
    // A link by name finds a Page with an ID; this one's is kept in a record.
    await saveItemIdentityRecord(nest, {
      schema: "nido.item-identity.v1",
      id: createId(),
      kind: "page",
      path: "projects/a/sub/deep.md",
      status: "active",
    });

    await copy(nest, "projects/a", "projects/b");

    expect(await read(nest, "projects/b/page.md")).toBe(
      "[[projects/b/x]], [x](x.md), [[x]], [[projects/b/sub/deep]] and [[other]]\n",
    );
    // The original's name link would match the copy too, so it gets the path it reaches now.
    // Its other links, and the file that links to it, stay as they were.
    expect(await read(nest, "projects/a/page.md")).toBe(
      "[[projects/a/x]], [x](x.md), [[x]], [[projects/a/sub/deep]] and [[other]]\n",
    );
    expect(await read(nest, "projects/other.md")).toBe("[[projects/a/x]]\n");
  });

  test("leaves a link that finds its item by ID", async () => {
    const text = `[X](../a/x.md "nido:${createId()}")\n`;
    const nest = await nestWith({ "a/x.md": "# X\n", "b/notes.md": text, "c/.keep": "" });

    await copy(nest, "b/notes.md", "c/notes.md");

    expect(await read(nest, "c/notes.md")).toBe(text);
  });

  test("a link that finds a copied Page by ID gets the copy's ID, and a path to it", async () => {
    const x = createId();
    const links = (folder: string, id: string) =>
      `[X](/project/${folder}/x.md "nido:${id}") and [X](x.md "nido:${id}")\n`;
    const nest = await nestWith({
      "project/a/x.md": createNidoPageDocument(x, "# X\n"),
      "project/a/notes.md": links("a", x),
    });

    await copy(nest, "project/a", "project/b");

    const copied = readNidoPageMetadata(await read(nest, "project/b/x.md"))?.id;
    expect(copied).toBeDefined();
    expect(copied).not.toBe(x);
    expect(await read(nest, "project/b/notes.md")).toBe(links("b", copied!));
    expect(await read(nest, "project/a/notes.md")).toBe(links("a", x));
  });

  test("a bare name elsewhere keeps reaching the original after a copy of its folder", async () => {
    const nest = await nestWith({
      "trip-plan/page.md": "[[itinerary]]\n",
      "trip-plan/days/itinerary.md": "# Itinerary\n",
      "other.md": "[[itinerary]] and [[trip-plan]]\n",
      "archive/.keep": "",
    });
    await record(nest, "trip-plan/days/itinerary.md");
    await record(nest, "trip-plan");

    const { plan, result } = await copy(nest, "trip-plan", "archive/trip-plan");

    // The copy's link leads to its copy; the others keep reaching the original.
    // `[[trip-plan]]` still finds the original by its path from the top, so it stays.
    expect(await read(nest, "archive/trip-plan/page.md")).toBe(
      "[[archive/trip-plan/days/itinerary]]\n",
    );
    expect(await read(nest, "trip-plan/page.md")).toBe("[[trip-plan/days/itinerary]]\n");
    expect(await read(nest, "other.md")).toBe("[[trip-plan/days/itinerary]] and [[trip-plan]]\n");
    expect(plan.links?.breaking).toEqual([]);
    expect(moveReview(plan).links).toBe("3 to update in 3 files: 1 copied, 2 staying");
    expect(moveReview(plan).files.map((file) => [file.path, file.moves])).toEqual([
      ["other.md", null],
      ["archive/trip-plan/page.md", "the copy"],
      ["trip-plan/page.md", null],
    ]);
    // Every link gets an edit, so nothing is left to list.
    expect(moveReview(plan).unfixed).toEqual([]);
    if (result.status !== "complete") throw new Error(result.status);
    expect(result.links?.edited.map((file) => file.editPath).sort()).toEqual([
      "archive/trip-plan/page.md",
      "other.md",
      "trip-plan/page.md",
    ]);
    expect(await linkTargetsOf(nest)).toEqual({ broken: [] });
  });

  test("--leave-links-in other.md lists the itinerary link in that file as left unchanged", async () => {
    const nest = await nestWith({
      "trip-plan/days/itinerary.md": "# Itinerary\n",
      "other.md": "[[itinerary]]\n",
      "archive/.keep": "",
    });
    await record(nest, "trip-plan/days/itinerary.md");

    const plan = await planContentTransfer("copy", nest, "trip-plan", nest, "archive/trip-plan", {
      leaveLinksIn: [join(nest, "other.md")],
    });

    expect(plan.links).toMatchObject({
      files: [],
      breaking: [{ path: "other.md", link: "[[itinerary]]", reason: "left" }],
    });
  });

  test("a link left as written is only listed when it stops working", async () => {
    const nest = await nestWith({
      "project/a.md": "[[project/b]] [b](/project/b.md) [up](../other.md)\n",
      "project/b.md": "# B\n",
      "other.md": "# Other\n",
      "archive/.keep": "",
    });
    const { plan } = await copy(nest, "project", "archive/project", { leaveLinks: true });
    // The first two still open the original. `../other.md` leads nowhere from the copy's place.
    expect(moveReview(plan).unfixed.map(({ path, link, reason }) => [path, link, reason])).toEqual([
      ["archive/project/a.md", "[up](../other.md)", "You chose not to update links"],
    ]);
    const { links } = await findBrokenLinks(nest);
    expect(links.map(({ path, link }) => [path, link])).toEqual([
      ["archive/project/a.md", "[up](../other.md)"],
    ]);
  });

  test("a left link that opens the copy works, and one that opens another item is listed", async () => {
    const nest = await nestWith({
      "area/project/a.md": "[[project/b]] [c](../c.md)\n",
      "area/project/b.md": "# B\n",
      "area/c.md": "# C\n",
      "c.md": "# Another C\n",
    });
    await record(nest, "area/project/b.md");
    const { plan } = await copy(nest, "area/project", "project", { leaveLinks: true });
    // From the copy, `[[project/b]]` opens the copied page, and `../c.md` opens the wrong page.
    expect(moveReview(plan).unfixed.map(({ path, link }) => [path, link])).toEqual([
      ["project/a.md", "[c](../c.md)"],
    ]);
    expect((await findBrokenLinks(nest)).links).toEqual([]);
  });

  test("a link with the page's ID keeps opening the original when it's left", async () => {
    const id = createId();
    const nest = await nestWith({
      "project/a.md": `[b](b.md "nido:${id}")\n`,
      "project/b.md": createNidoPageDocument(id, "# B\n"),
      "archive/.keep": "",
    });
    const { plan } = await copy(nest, "project", "archive/project", { leaveLinks: true });
    expect(moveReview(plan).unfixed).toEqual([]);
    expect((await findBrokenLinks(nest)).links).toEqual([]);
  });

  test("a copied file's links left as written show at its place in the copy", async () => {
    const files = {
      "trip-plan/page.md": "[[itinerary]]\n",
      "trip-plan/days/itinerary.md": "# Itinerary\n",
      "archive/.keep": "",
    };
    const unfixed = async (nest: string, options = {}) => {
      await record(nest, "trip-plan/days/itinerary.md");
      const plan = await planContentTransfer(
        "copy",
        nest,
        "trip-plan",
        nest,
        "archive/trip-plan",
        options,
      );
      return moveReview(plan)
        .unfixed.map((item) => item.path)
        .sort();
    };

    const left = await nestWith(files);
    expect(await unfixed(left, { leaveLinksIn: [join(left, "trip-plan/page.md")] })).toEqual([
      "archive/trip-plan/page.md",
      "trip-plan/page.md",
    ]);

    const readOnly = await nestWith(files);
    await chmod(join(readOnly, "trip-plan/page.md"), 0o444);
    expect(await unfixed(readOnly)).toEqual(["archive/trip-plan/page.md", "trip-plan/page.md"]);
  });

  test("a copy out of a Git repository updates its links; one in a copied repository doesn't", async () => {
    const nest = await nestWith({
      "repo/trip-plan/page.md": "[x](../../x.md)\n",
      "x.md": "# X\n",
      "top/x/y/.keep": "",
    });
    await writeGitRepository(join(nest, "repo"));

    const { plan } = await copy(nest, "repo/trip-plan", "top/x/y/trip-plan");

    expect(plan.links?.skipped).toEqual([]);
    expect(await read(nest, "top/x/y/trip-plan/page.md")).toBe("[x](../../../../x.md)\n");
    expect(await read(nest, "repo/trip-plan/page.md")).toBe("[x](../../x.md)\n");

    const copied = await planContentTransfer("copy", nest, "repo", nest, "top/repo");
    expect(copied.links?.skipped).toMatchObject([
      {
        path: "repo/trip-plan/page.md",
        copyPath: "top/repo/trip-plan/page.md",
        reason: "git-repository",
      },
    ]);
  });

  test("recovery finishes a copy that stopped after fixing a link in the original", async () => {
    const nest = await nestWith({
      "trip-plan/page.md": "[[itinerary]]\n",
      "trip-plan/days/itinerary.md": "# Itinerary\n",
      "archive/.keep": "",
    });
    await record(nest, "trip-plan/days/itinerary.md");
    const plan = await planContentTransfer("copy", nest, "trip-plan", nest, "archive/trip-plan");
    // The copy stops once the original's link is written, before the copy's own.
    const fs = {
      ...nodeFileSystem,
      async rename(from: string, to: string) {
        if (to === join(nest, "archive", "trip-plan", "page.md")) throw new Error("simulated stop");
        return nodeFileSystem.rename(from, to);
      },
    };
    expect(await executeContentTransfer(plan, approve(plan), { fs })).toMatchObject({
      status: "interrupted",
      recovery: "required",
    });

    expect(await recoverContentTransfer(nest, plan.id)).toMatchObject({ status: "complete" });
    expect(await read(nest, "trip-plan/page.md")).toBe("[[trip-plan/days/itinerary]]\n");
    expect(await read(nest, "archive/trip-plan/page.md")).toBe(
      "[[archive/trip-plan/days/itinerary]]\n",
    );
  });

  test("a read-only copied file is listed as one Nido can't write, and left", async () => {
    const nest = await nestWith({
      "inbox/notes.md": "![Chart](chart.png)\n",
      "inbox/chart.png": "png",
      "archive/.keep": "",
    });
    await chmod(join(nest, "inbox/notes.md"), 0o444);

    const { plan, result } = await copy(nest, "inbox/notes.md", "archive/notes.md");

    expect(plan.links).toMatchObject({
      files: [],
      skipped: [{ path: "inbox/notes.md", reason: "unwritable", links: 1 }],
    });
    // The preview lists it; the run had nothing to skip.
    expect(await read(nest, "archive/notes.md")).toBe("![Chart](chart.png)\n");
    expect(result).toMatchObject({ links: { edited: [], skipped: [] } });
  });

  test("recovery updates the links of a copy that stopped before it did", async () => {
    const nest = await nestWith({ "inbox/notes.md": "![](chart.png)\n", "inbox/chart.png": "" });
    await mkdir(join(nest, "archive"));
    const plan = await planContentTransfer(
      "copy",
      nest,
      "inbox/notes.md",
      nest,
      "archive/notes.md",
    );
    // The copy stops as its links are written.
    const fs = {
      ...nodeFileSystem,
      async rename(from: string, to: string) {
        if (to === join(nest, "archive", "notes.md")) throw new Error("simulated stop");
        return nodeFileSystem.rename(from, to);
      },
    };
    expect(await executeContentTransfer(plan, approve(plan), { fs })).toMatchObject({
      status: "interrupted",
      recovery: "required",
    });
    expect(await read(nest, "archive/notes.md")).toBe("![](chart.png)\n");

    expect(await recoverContentTransfer(nest, plan.id)).toMatchObject({ status: "complete" });
    expect(await read(nest, "archive/notes.md")).toBe("![](../inbox/chart.png)\n");
  });
});
