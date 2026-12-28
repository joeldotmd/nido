import { afterEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { writeGitRepository } from "../testing/git-repository.js";
import { canLockFolders, UNREADABLE_MODES } from "../testing/unreadable-folder.js";
import { createId } from "../utils/id.js";
import { frontmatterBounds } from "./frontmatter-bounds.js";
import { buildIdMap } from "./id-map.js";
import { isWithin } from "./link-rewrite.js";
import { resolveLink } from "./link-resolution.js";
import { mdastParser } from "./markdown/mdast-parser.js";
import { eachLimited, planMoveLinks, type LinkEditNote, type MoveLinkPlan } from "./move-links.js";
import { moveReview } from "./move-review.js";
import { linkReferences } from "./page-blocks.js";
import { createNidoPageDocument } from "./page-metadata.js";
import { executeContentTransfer, planContentTransfer } from "./transfer.js";

const made: string[] = [];
afterEach(async () => {
  await Promise.all(made.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

type Files = Record<string, string | Uint8Array>;

async function writeFiles(root: string, files: Files): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }
}

async function nestWith(files: Files): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "nido-move-links-"));
  made.push(root);
  await mkdir(join(root, ".nido"));
  await writeFiles(root, files);
  return root;
}

/** A Page with an ID, which a bare name can find. */
const withId = (body: string) => createNidoPageDocument(createId(), body);

async function planMove(root: string, source: string, target: string): Promise<MoveLinkPlan> {
  const plan = await planContentTransfer("move", root, source, root, target);
  expect(plan.conflicts).toEqual([]);
  return plan.links!;
}

const BOM = "﻿";

/** Each edited file's text, by its path before the move, with its edits made. */
async function editedTexts(links: MoveLinkPlan): Promise<Record<string, string>> {
  const texts: Record<string, string> = {};
  for (const file of links.files) {
    const raw = await readFile(join(file.nestRootPath, file.path), "utf8");
    const bom = raw.startsWith(BOM) ? BOM : "";
    let text = raw.slice(bom.length);
    for (const edit of [...file.edits].sort((a, b) => b.start - a.start)) {
      text = text.slice(0, edit.start) + edit.replacement + text.slice(edit.end);
    }
    texts[file.path] = bom + text;
  }
  return texts;
}

const notesOf = (links: MoveLinkPlan): (LinkEditNote | null)[] =>
  links.files.flatMap((file) => file.edits.map((edit) => edit.note));

const PROJECT: Files = {
  "projects/nido/plan.md": withId("# Plan\n\n## Goals\n"),
  "projects/nido/my plan.md": "Mine\n",
  "projects/nido/img.png": new Uint8Array([1, 2, 3]),
  "concepts/a.md": "A\n",
};

type RewriteCase = {
  name: string;
  files: Files;
  move?: [string, string];
  /** Every file the plan edits, with its text after the edits. */
  edited: Record<string, string>;
  notes?: (LinkEditNote | null)[];
};

const PLAN_ID = createId();

const rewriteCases: RewriteCase[] = [
  {
    name: "full-path wiki links keep their alias, heading, `.md` and leading `/`",
    files: {
      "index.md":
        "[[projects/nido/plan|the plan]] [[projects/nido/plan#Goals]] [[/projects/nido/plan.md]]\n",
    },
    edited: {
      "index.md":
        "[[personal/nido/plan|the plan]] [[personal/nido/plan#Goals]] [[/personal/nido/plan.md]]\n",
    },
  },
  {
    name: "a wiki link in a table cell keeps its escaped bar",
    files: { "index.md": "| Page |\n| --- |\n| [[projects/nido/plan\\|Plan]] |\n" },
    edited: { "index.md": "| Page |\n| --- |\n| [[personal/nido/plan\\|Plan]] |\n" },
  },
  {
    name: "a relative wiki link into what moves stays relative",
    files: { "concepts/b.md": "[[../projects/nido/plan]]\n" },
    edited: { "concepts/b.md": "[[../personal/nido/plan]]\n" },
  },
  {
    name: "a relative link out of what moves is written from the file's new place",
    files: { "projects/nido/notes.md": "[[../../concepts/a]] [a](../../concepts/a.md) [[plan]]\n" },
    move: ["projects/nido", "personal/projects/nido"],
    edited: {
      "projects/nido/notes.md": "[[../../../concepts/a]] [a](../../../concepts/a.md) [[plan]]\n",
    },
  },
  {
    name: "Markdown links and images keep their encoding, brackets, title, query, heading and `./`",
    files: {
      "index.md":
        '[a](projects/nido/my%20plan.md?v=1#goals "Title") [b](<projects/nido/my plan.md>) ![i](./projects/nido/img.png) [c](/projects/nido/plan.md)\n',
    },
    edited: {
      "index.md":
        '[a](personal/nido/my%20plan.md?v=1#goals "Title") [b](<personal/nido/my plan.md>) ![i](./personal/nido/img.png) [c](/personal/nido/plan.md)\n',
    },
  },
  {
    name: "a link with a nido:<id> title gets the new path too",
    files: { "index.md": `[p](projects/nido/plan.md "nido:${PLAN_ID}")\n` },
    edited: { "index.md": `[p](personal/nido/plan.md "nido:${PLAN_ID}")\n` },
  },
  {
    name: "links to a folder keep the ending they had",
    files: {
      "projects/nido/page.md": "Nido\n",
      "index.md":
        "[[projects/nido]] [[projects/nido/page]] [f](projects/nido/) [g](projects/nido/page.md)\n",
    },
    edited: {
      "index.md":
        "[[personal/nido]] [[personal/nido/page]] [f](personal/nido/) [g](personal/nido/page.md)\n",
    },
  },
  {
    name: "code, inline code and frontmatter are left alone",
    files: {
      "index.md":
        '---\nrelated: "[[projects/nido/plan]]"\n---\n`[[projects/nido/plan]]`\n\n```\n[[projects/nido/plan]]\n```\n\n[[projects/nido/plan]]\n',
    },
    edited: {
      "index.md":
        '---\nrelated: "[[projects/nido/plan]]"\n---\n`[[projects/nido/plan]]`\n\n```\n[[projects/nido/plan]]\n```\n\n[[personal/nido/plan]]\n',
    },
  },
  {
    name: "CRLF line endings and a BOM are kept",
    files: { "index.md": `${BOM}# Links\r\n\r\n[[projects/nido/plan]]\r\n` },
    edited: { "index.md": `${BOM}# Links\r\n\r\n[[personal/nido/plan]]\r\n` },
  },
  {
    name: "a broken full path under what moves gets the new path; other broken links stay",
    files: {
      "index.md":
        "[[projects/nido/gone]] [[elsewhere/gone]] [x](projects/nido/gone.md) [y](/projects/nido/gone.md)\n",
    },
    edited: {
      "index.md":
        "[[personal/nido/gone]] [[elsewhere/gone]] [x](projects/nido/gone.md) [y](/personal/nido/gone.md)\n",
    },
    notes: ["still-broken", "still-broken"],
  },
  {
    name: "links that still reach their item, and external links, aren't edited",
    files: {
      "index.md": "[[concepts/a]] [x](https://example.org/projects/nido) [[projects/nido-old]]\n",
    },
    edited: {},
  },
  {
    name: "a rename turns a bare name into the new name",
    files: { "index.md": "[[plan]] [[plan|Plan]]\n" },
    move: ["projects/nido/plan.md", "projects/nido/goals.md"],
    edited: { "index.md": "[[goals]] [[goals|Plan]]\n" },
    notes: [null, null],
  },
  {
    name: "a bare name that would reach another Page becomes a full path",
    files: { "b/notes.md": withId("B\n"), "index.md": "[[plan]]\n" },
    move: ["projects/nido/plan.md", "projects/nido/notes.md"],
    edited: { "index.md": "[[projects/nido/notes]]\n" },
    notes: ["made-full-path"],
  },
  {
    name: "a moved file's links to its neighbors follow it",
    files: { "notes/a.md": "[b](b.md) [[c]]\n", "notes/b.md": "B\n", "notes/c.md": "C\n" },
    move: ["notes/a.md", "archive/a.md"],
    edited: { "notes/a.md": "[b](../notes/b.md) [[notes/c]]\n" },
    notes: [null, "made-full-path"],
  },
];

describe("the link edits a move plans", () => {
  for (const rewrite of rewriteCases) {
    test(rewrite.name, async () => {
      const root = await nestWith({ ...PROJECT, ...rewrite.files });
      await mkdir(join(root, "personal", "projects"), { recursive: true });
      await mkdir(join(root, "archive"), { recursive: true });
      const [source, target] = rewrite.move ?? ["projects/nido", "personal/nido"];
      const links = await planMove(root, source, target);
      expect(await editedTexts(links)).toEqual(rewrite.edited);
      if (rewrite.notes) expect(notesOf(links)).toEqual(rewrite.notes);
      expect(links.breaking).toEqual([]);
      expect(links.skipped).toEqual([]);
    });
  }

  test("an edit gives its line, and the whole link before and after", async () => {
    const root = await nestWith({
      ...PROJECT,
      "index.md": "# T\n\nSee [[projects/nido/plan|it]].\n",
    });
    await mkdir(join(root, "personal"));
    const links = await planMove(root, "projects/nido", "personal/nido");
    expect(links.files).toEqual([
      {
        nestRootPath: root,
        path: "index.md",
        editNestRootPath: root,
        editPath: "index.md",
        movesWithSource: false,
        sha256: new Bun.CryptoHasher("sha256")
          .update(await readFile(join(root, "index.md")))
          .digest("hex"),
        edits: [
          {
            start: 11,
            end: 29,
            line: 3,
            before: "[[projects/nido/plan|it]]",
            after: "[[personal/nido/plan|it]]",
            replacement: "personal/nido/plan",
            note: null,
          },
        ],
      },
    ]);
  });

  test("the links are read through the transfer's own file system", async () => {
    const root = await nestWith({ ...PROJECT, "index.md": "[[projects/nido/plan]]\n" });
    await mkdir(join(root, "personal"));
    const plan = await planContentTransfer("move", root, "projects/nido", root, "personal/nido", {
      fs: {
        ...nodeFileSystem,
        isWritable: async (path) => !path.endsWith("index.md") && nodeFileSystem.isWritable(path),
      },
    });
    expect(plan.links!.files).toEqual([]);
    expect(plan.links!.skipped).toEqual([
      { nestRootPath: root, path: "index.md", reason: "unwritable", links: 1 },
    ]);
  });

  test("a read-only file is listed as unwritable, also when the account could write it", async () => {
    const root = await nestWith({ ...PROJECT, "index.md": "[[projects/nido/plan]]\n" });
    await mkdir(join(root, "personal"));
    await chmod(join(root, "index.md"), 0o444);
    // As root, the system would let Nido write the file. Only the mode says no.
    const plan = await planContentTransfer("move", root, "projects/nido", root, "personal/nido", {
      fs: { ...nodeFileSystem, isWritable: async () => true },
    });
    expect(plan.links!.files).toEqual([]);
    expect(plan.links!.skipped).toEqual([
      { nestRootPath: root, path: "index.md", reason: "unwritable", links: 1 },
    ]);
  });

  test("links inside a sync tool's folders are updated like any others, and not inside .git", async () => {
    const root = await nestWith({
      ...PROJECT,
      ".stversions/notes~20261119-101010.md": "[[projects/nido/plan]]\n",
      ".git/notes.md": "[[projects/nido/plan]]\n",
      "code/.git/notes.md": "[[projects/nido/plan]]\n",
    });
    await mkdir(join(root, "personal"));
    const links = await planMove(root, "projects/nido", "personal/nido");
    expect(links.skipped).toEqual([]);
    expect(Object.keys(await editedTexts(links))).toEqual([".stversions/notes~20261119-101010.md"]);
    expect(await editedTexts(links)).toMatchObject({
      ".stversions/notes~20261119-101010.md": "[[personal/nido/plan]]\n",
    });
  });

  test("copying concepts needs no link edits and planning the move leaves index.md unchanged", async () => {
    const root = await nestWith({ ...PROJECT, "index.md": "[[projects/nido/plan]]\n" });
    await mkdir(join(root, "personal"));
    const copy = await planContentTransfer("copy", root, "concepts", root, "personal/concepts");
    expect(copy.links).toEqual({ files: [], breaking: [], skipped: [] });
    await planMove(root, "projects/nido", "personal/nido");
    expect(await readFile(join(root, "index.md"), "utf8")).toBe("[[projects/nido/plan]]\n");
  });
});

/** Where every link in the Nest's Markdown goes, by the file's path and the link's place in it. */
async function linkTargets(root: string): Promise<Map<string, (string | null)[]>> {
  const idMap = await buildIdMap(root, { fresh: true });
  const targets = new Map<string, (string | null)[]>();
  const walk = async (folder: string): Promise<void> => {
    for (const entry of await readdir(join(root, folder), { withFileTypes: true })) {
      if (entry.name === ".nido") continue;
      const path = folder === "." ? entry.name : `${folder}/${entry.name}`;
      if (entry.isDirectory()) await walk(path);
      else if (path.endsWith(".md")) {
        const text = await readFile(join(root, path), "utf8");
        const parsed = mdastParser.parse(text, frontmatterBounds(text)?.bodyStart ?? 0);
        const found = [];
        for (const link of linkReferences(parsed, text)) {
          const target = await resolveLink(root, path, link, { nestId: root, idMap });
          found.push(target.kind === "item" ? target.path : null);
        }
        targets.set(path, found);
      }
    }
  };
  await walk(".");
  return targets;
}

function movedTo(source: string, target: string, path: string): string {
  return isWithin(source, path) ? target + path.slice(source.length) : path;
}

describe("after a move and its planned link edits", () => {
  const nest: Files = {
    "index.md": withId(
      "[[projects/nido/plan]] [[plan]] [[projects/nido]] [p](projects/nido/plan.md) ![i](projects/nido/img.png) [[concepts/a]]\n",
    ),
    "concepts/a.md": withId("[[../projects/nido/plan#Goals]] [n](../projects/nido/my%20plan.md)\n"),
    "projects/nido/page.md": withId("[[plan]] [[sub/deep]] [a](../../concepts/a.md) [[index]]\n"),
    "projects/nido/plan.md": withId(
      "# Plan\n\n## Goals\n\n[[../../index]] [[projects/nido/sub/deep]]\n",
    ),
    "projects/nido/my plan.md": "[back](../../index.md) [up](page.md)\n",
    "projects/nido/img.png": new Uint8Array([1, 2, 3]),
    "projects/nido/sub/deep.md": withId("[[../plan]] [[/concepts/a.md]] [i](../img.png)\n"),
  };

  const moves: [string, string, string][] = [
    ["one file", "projects/nido/sub/deep.md", "concepts/deep.md"],
    ["a rename", "projects/nido/plan.md", "projects/nido/goals.md"],
    ["a Page folder", "projects/nido", "personal/nido"],
    ["a folder of many", "projects", "personal/projects"],
  ];

  for (const [name, source, target] of moves) {
    test(`every link still reaches its item: ${name}`, async () => {
      const root = await nestWith(nest);
      await mkdir(join(root, "personal"));
      const before = await linkTargets(root);
      expect([...before.values()].flat()).not.toContain(null);

      const plan = await planContentTransfer("move", root, source, root, target);
      expect(plan.links!.breaking).toEqual([]);
      const edited = await editedTexts(plan.links!);
      const result = await executeContentTransfer(plan, {
        confirmed: true,
        planId: plan.id,
        authority: "local-scripted",
      });
      expect(result.status).toBe("complete");
      // The run made exactly the edits the preview listed.
      for (const file of plan.links!.files) {
        expect(await readFile(join(file.editNestRootPath, file.editPath), "utf8")).toBe(
          edited[file.path]!,
        );
      }

      const after = await linkTargets(root);
      for (const [path, targets] of before) {
        expect([path, after.get(movedTo(source, target, path))]).toEqual([
          path,
          targets.map((item) => item && movedTo(source, target, item)),
        ]);
      }
    });
  }

  test("into another Nest: links between what moves are fixed, links across are listed", async () => {
    const home = await nestWith({});
    const source = join(home, "nests", "source");
    const target = join(home, "nests", "target");
    await mkdir(join(source, ".nido"), { recursive: true });
    await mkdir(join(target, ".nido"), { recursive: true });
    await writeFiles(source, {
      "index.md": "[[projects/nido/plan]]\n",
      "concepts/a.md": "A\n",
      "projects/nido/plan.md": "[[projects/nido/sub/x]] [a](../../concepts/a.md)\n",
      "projects/nido/sub/x.md": "X\n",
    });
    const plan = await planContentTransfer(
      "move",
      home,
      "nests/source/projects/nido",
      home,
      "nests/target/nido",
    );
    expect(plan.status).toBe("ready");
    expect(await editedTexts(plan.links!)).toEqual({
      "projects/nido/plan.md": "[[nido/sub/x]] [a](../../concepts/a.md)\n",
    });
    expect(plan.links!.files[0]).toMatchObject({
      nestRootPath: source,
      editNestRootPath: target,
      editPath: "nido/plan.md",
      movesWithSource: true,
    });
    expect(plan.links!.breaking).toEqual([
      {
        nestRootPath: source,
        path: "index.md",
        line: 1,
        link: "[[projects/nido/plan]]",
        reason: "another-nest",
      },
      {
        nestRootPath: source,
        path: "projects/nido/plan.md",
        line: 1,
        link: "[a](../../concepts/a.md)",
        reason: "another-nest",
      },
    ]);
  });
});

describe("files a move's links leave alone", () => {
  test("a nested repository, an unwritable file and a file that isn't UTF-8 are listed", async () => {
    const root = await nestWith({
      ...PROJECT,
      "repo/notes.md": "[[projects/nido/plan]]\n",
      "locked.md": "[[projects/nido/plan]]\n",
      "latin.md": new Uint8Array([...Buffer.from("[[projects/nido/plan]] "), 0xff, 0x0a]),
      "other.md": "[[projects/nido/plan]]\n",
    });
    await writeGitRepository(join(root, "repo"));
    await mkdir(join(root, "personal"));
    const links = await planMoveLinks(
      {
        sourceNestRootPath: root,
        sourceAbsolutePath: join(root, "projects", "nido"),
        targetNestRootPath: root,
        targetPath: "personal/nido",
        sourceKind: "directory",
      },
      {
        fs: {
          ...nodeFileSystem,
          readBytes: nodeFileSystem.readBytes,
          isWritable: async (path) =>
            !path.endsWith("locked.md") && nodeFileSystem.isWritable(path),
        },
      },
    );
    expect(links.files.map((file) => file.path)).toEqual(["other.md"]);
    expect(links.skipped).toEqual([
      { nestRootPath: root, path: "latin.md", reason: "not-utf8", links: null },
      { nestRootPath: root, path: "locked.md", reason: "unwritable", links: 1 },
      { nestRootPath: root, path: "repo/notes.md", reason: "git-repository", links: 1 },
    ]);
  });

  test("a file the parser fails on keeps its links and is listed, and the others are updated", async () => {
    const root = await nestWith({
      ...PROJECT,
      "bad.md": "[[projects/nido/plan]] fails\n",
      "other.md": "[[projects/nido/plan]]\n",
    });
    await mkdir(join(root, "personal"));
    const parser = {
      parse(source: string, bodyStart: number) {
        if (source.includes("fails")) throw new Error("Markdown text node has no source position");
        return mdastParser.parse(source, bodyStart);
      },
    };
    const links = await planMoveLinks(
      {
        sourceNestRootPath: root,
        sourceAbsolutePath: join(root, "projects", "nido"),
        targetNestRootPath: root,
        targetPath: "personal/nido",
        sourceKind: "directory",
      },
      { parser },
    );
    expect(links.files.map((file) => file.path)).toEqual(["other.md"]);
    expect(links.skipped).toEqual([
      { nestRootPath: root, path: "bad.md", reason: "unreadable", links: null },
    ]);
  });
});

describe.skipIf(!canLockFolders)("a move beside a folder that can't be read", () => {
  for (const mode of UNREADABLE_MODES) {
    test(`lists the folder once, and still moves (mode ${mode.toString(8).padStart(3, "0")})`, async () => {
      const root = await nestWith({
        "plan.md": "# Plan\n",
        "index.md": "[plan](plan.md)\n",
        "locked/one.md": "[plan](../plan.md)\n",
        "locked/deep/two.md": "[plan](../../plan.md)\n",
      });
      const locked = join(root, "locked");
      await chmod(locked, mode);
      try {
        const plan = await planContentTransfer("move", root, "plan.md", root, "later.md");
        expect(plan.conflicts).toEqual([]);
        expect(plan.links?.skipped).toEqual([
          { nestRootPath: root, path: "locked", reason: "unreadable", folder: true, links: null },
        ]);
        expect(moveReview(plan).unfixed).toEqual([
          { path: "locked", line: null, link: null, reason: "Unable to read folder" },
        ]);
        expect(plan.links?.files.map((file) => file.path)).toEqual(["index.md"]);
        const result = await executeContentTransfer(plan, {
          confirmed: true,
          planId: plan.id,
          authority: "local-api",
        });
        expect(result).toMatchObject({
          status: "complete",
          links: { edited: [{ editPath: "index.md" }] },
        });
      } finally {
        await chmod(locked, 0o755);
      }
      expect(await readFile(join(root, "index.md"), "utf8")).toBe("[plan](later.md)\n");
      expect(await readFile(join(locked, "one.md"), "utf8")).toBe("[plan](../plan.md)\n");
    });
  }
});

describe("eachLimited", () => {
  test("starts no new task once one fails", async () => {
    const started: number[] = [];
    const items = Array.from({ length: 100 }, (_, index) => index);
    const run = eachLimited(items, async (item) => {
      started.push(item);
      await Promise.resolve();
      if (item === 0) throw new Error("failed");
    });
    await expect(run).rejects.toThrow("failed");
    // Let any worker still going take its next item, as it did before. The tasks only wait on
    // microtasks, so draining the queue settles them without a real sleep.
    for (let tick = 0; tick < 1000; tick += 1) await Promise.resolve();
    // Only the first batch, already running when the task failed, ever started.
    expect(started.length).toBeLessThan(items.length);
    expect(started.length).toBeLessThanOrEqual(32);
  });
});
