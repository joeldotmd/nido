import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { z } from "zod";
import { refreshNestCatalog } from "../content/catalog.js";
import { DEFAULT_HIDDEN_RULES } from "../content/hidden-rules.js";
import { moveToTrash } from "../content/trash.js";
import { PathPatternError } from "../content/path-pattern.js";
import { ContentInspectError, type ContentTreeEvent } from "../content/types.js";
import { buildSampleHome } from "../testing/sample-home.js";
import { createId } from "../utils/id.js";
import type { NestActionContext } from "./context.js";
import { ActionInputError, runAction, type Action } from "./define-action.js";
import { deletePreviewAction } from "./delete-actions.js";
import { findFilesAction } from "./find-files-action.js";
import { inspectAction } from "./inspect-action.js";
import { listAction } from "./list-action.js";
import { findAction, pagesAction, projectsAction } from "./nest-actions.js";
import { previewImageAction } from "./preview-image-action.js";
import { readAction } from "./read-action.js";
import { searchAction } from "./search-action.js";
import { searchTextAction, TextQueryError } from "./search-text-action.js";
import { trashListAction, trashShowAction } from "./trash-actions.js";
import { treeAction } from "./tree-action.js";

let dir = "";
let context: NestActionContext = { folder: "", nestRoot: "" };

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-reading-actions-"));
  const home = await buildSampleHome(dir, { variant: "demo" });
  const nestRoot = home.nests[0]!.path;
  await writeFile(join(nestRoot, "resources/broken.nido-ref"), "schema: nido.reference.v1\n");
  for (const text of ["first\n", "second\n"]) {
    await writeFile(join(nestRoot, "inbox/draft.txt"), text);
    await moveToTrash(nestRoot, "inbox/draft.txt", { authority: "local-cli" });
  }
  context = { folder: nestRoot, nestRoot, trashRetention: "30-days" };
}, 30_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function answer<Input extends z.ZodType, Output extends z.ZodType>(
  action: Action<Input, Output, NestActionContext>,
  input: z.input<Input>,
): Promise<z.output<Output>> {
  const result = await runAction(action, input, context);
  expect(action.output.parse(result)).toEqual(result);
  return result;
}

describe("action answers match their schemas", () => {
  test("list and tree", async () => {
    const { entries } = await answer(listAction, { path: "resources" });
    const kinds = entries.map(({ entry }) => ("kind" in entry ? entry.kind : entry.entryKind));
    expect(new Set(kinds)).toEqual(
      new Set(["container", "page", "reference", "symlink", "invalid-reference"]),
    );
    await answer(listAction, { path: ".", pagesOnly: true });
    await answer(treeAction, { path: ".", depth: 5, includeInternal: true });
    await answer(treeAction, { path: ".", types: ["project"] });
  });

  test("preview an image by its content, up to a size", async () => {
    const path = "resources/samples/sample.png";
    const image = await answer(previewImageAction, { path, maxBytes: 1_000_000 });
    if (image.kind !== "image") throw new Error(`Got ${image.kind}`);
    expect(image).toMatchObject({ path, mediaType: "image/png", size: image.data.length });
    expect(await answer(previewImageAction, { path, maxBytes: image.size - 1 })).toEqual({
      kind: "too-large",
      path,
      mediaType: "image/png",
      size: image.size,
    });
    await writeFile(join(context.nestRoot, "inbox/broken.png"), "not a picture");
    await writeFile(join(context.nestRoot, "inbox/empty.png"), "");
    for (const name of ["inbox/broken.png", "inbox/empty.png"]) {
      const broken = await answer(previewImageAction, { path: name, maxBytes: 1_000_000 });
      expect(broken).toEqual({ kind: "not-image", path: name });
    }
  });

  test.each([
    "resources/samples",
    "resources/syntax-tour",
    "resources/samples/notes.txt",
    "resources/health.nido-ref",
    "resources/syntax-tour-link",
    "resources/broken.nido-ref",
    "code/app",
  ])("inspect %s", async (path) => {
    expect((await answer(inspectAction, { path })).path).toBe(path);
  });

  test.each([
    ["resources/samples", "container"],
    ["areas/health", "page"],
    ["resources/broken-metadata", "page"],
    ["inbox/quick-note.md", "page"],
    ["resources/samples/notes.txt", "file"],
    ["resources/samples/sample.png", "file"],
    ["resources/health.nido-ref", "reference"],
  ])("read %s", async (path, kind) => {
    expect<string>((await answer(readAction, { path })).kind).toBe(kind);
  });

  test("list trash entries, read a trashed item, and preview permanent deletion", async () => {
    const { entries } = await answer(trashListAction, {});
    expect(entries.map(({ path }) => path)).toEqual(["inbox/draft.txt", "inbox/draft.txt"]);
    expect((await answer(trashListAction, { show: "projects" })).entries).toEqual([]);
    const { id: entryId } = entries[0]!;
    expect(await answer(trashShowAction, { entryId })).toMatchObject({
      content: { kind: "text", text: "second\n" },
      trash: { entryId },
    });
    const preview = { path: "inbox/draft.txt", name: "draft.txt", kind: "file", items: null };
    expect(await answer(deletePreviewAction, { entryId })).toMatchObject(preview);
    expect(await answer(deletePreviewAction, { trashedPath: "inbox/draft.txt" })).toMatchObject({
      ...preview,
      entryId,
    });
    expect(await answer(deletePreviewAction, { path: "resources" })).toMatchObject({
      path: "resources",
      kind: "container",
      items: expect.any(Number),
    });
    for (const input of [{}, { path: "resources", entryId }]) {
      const refused = await answer(deletePreviewAction, input).catch((error: unknown) => error);
      expect(refused).toBeInstanceOf(ActionInputError);
    }
  });

  test("find, pages, and projects", async () => {
    expect((await answer(findAction, { name: "e" })).items.length).toBeGreaterThan(20);
    expect((await answer(pagesAction, { pagesOnly: true })).length).toBeGreaterThan(0);
    expect((await answer(projectsAction, {})).hidden).toHaveLength(1);
  });

  test("find, pages, and projects with a Collection", async () => {
    const path = "projects/book-club";
    await mkdir(join(context.nestRoot, path), { recursive: true });
    await writeFile(
      join(context.nestRoot, path, "page.md"),
      `---\nnido:\n  schema: nido.page.v1\n  id: ${createId()}\n  role: project\n  collection: {}\n---\n`,
    );
    await refreshNestCatalog(context.nestRoot, { source: "startup" });
    const collection = expect.objectContaining({
      path,
      collectionLayout: "table",
      modes: ["collection", "page", "contents", "source"],
    });
    expect((await answer(findAction, { name: "book-club" })).items).toEqual([collection]);
    const groups = await answer(pagesAction, {});
    expect(groups.flatMap(({ pages }) => pages)).toContainEqual(collection);
    expect((await answer(projectsAction, {})).items).toContainEqual(collection);
  });
});

describe("find", () => {
  const problemsOf = async (input: z.input<typeof findAction.input>, folder?: string) => {
    const search = runAction(findAction, input, folder === undefined ? context : { folder });
    const error = await search.catch((caught: unknown) => caught);
    if (!(error instanceof ActionInputError)) throw error;
    return error.problems.map(({ field }) => field);
  };

  test("ignores case in patterns unless caseSensitive is true", async () => {
    const paths = async (input: z.input<typeof findAction.input>) =>
      (await answer(findAction, input)).items.map(({ path }) => path);
    expect(await paths({ pattern: "INBOX/*.LOG" })).toEqual(["inbox/notes.log"]);
    expect(await paths({ pattern: "INBOX/*.LOG", caseSensitive: true })).toEqual([]);
    const refused = runAction(findAction, { pattern: "" }, context);
    expect(await refused.catch((caught: unknown) => caught)).toEqual(
      new PathPatternError("", "empty"),
    );
  });

  test("returns folder-relative paths and no item IDs outside a Nest", async () => {
    const folder = join(context.folder, "inbox");
    const result = await runAction(findAction, { name: "notes" }, { folder });
    expect(findAction.output.parse(result)).toEqual(result);
    expect(result).toMatchObject({ truncated: false, unreadable: 0, stopped: false });
    expect(result.items).toMatchObject([{ path: "notes.log", id: null }]);
  });

  test("requires a name or pattern and rejects incompatible filters", async () => {
    expect(await problemsOf({})).toEqual([""]);
    expect(await problemsOf({ name: "a", pattern: "*" })).toEqual([""]);
    expect(await problemsOf({ name: "a", caseSensitive: true })).toEqual(["caseSensitive"]);
    expect(await problemsOf({ pattern: "*", canContain: true })).toEqual(["canContain"]);
    expect(await problemsOf({ name: "a", pagesOnly: true, outside: "b" }, dir)).toEqual([
      "pagesOnly",
      "outside",
    ]);
  });
});

describe("read", () => {
  test("applies byte limits and accepts empty files without a line range", async () => {
    await writeFile(join(context.nestRoot, "limits.txt"), "one\ntwo\nthree\n");
    await writeFile(join(context.nestRoot, "empty.txt"), "");
    const limits = { maxBytes: 8, maxLineBytes: 2 };
    expect(await answer(readAction, { path: "limits.txt", ...limits })).toMatchObject({
      text: "on\ntw\n",
      nextStartLine: 3,
      cutLines: [1, 2],
    });
    expect(await answer(readAction, { path: "empty.txt", ...limits })).toMatchObject({
      text: "",
      totalLines: 0,
    });
  });

  test("reads lines from pages and trashed files and rejects reversed ranges", async () => {
    expect(await answer(readAction, { path: "resources/samples/sample.png", endLine: 2 })).toEqual(
      expect.objectContaining({ kind: "binary" }),
    );
    const trashed = await answer(readAction, { path: "inbox/draft.txt", startLine: 1 });
    expect(trashed).toMatchObject({ kind: "text", path: "inbox/draft.txt", text: "second\n" });
    expect(trashed.trash?.path).toBe("inbox/draft.txt");

    const page = { path: "areas/health", startLine: 1, endLine: 1 };
    expect(await answer(readAction, page)).toMatchObject({ path: "areas/health/page.md" });

    const backwards = runAction(readAction, { ...page, startLine: 2 }, context);
    expect(await backwards.catch((caught: unknown) => caught)).toBeInstanceOf(ActionInputError);
  });

  test("looks in the trash only with the Nest's top folder", async () => {
    const input = { path: "inbox/draft.txt" };
    const trashed = await answer(readAction, input);
    expect(trashed).toMatchObject({ kind: "file", content: { text: "second\n" } });
    expect(trashed.trash?.path).toBe("inbox/draft.txt");
    expect(trashed.trashedAtPath).toHaveLength(1);

    const outsideNest = runAction(readAction, input, { folder: context.folder });
    const error = await outsideNest.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ContentInspectError);
    expect(error).toMatchObject({ code: "not-found" });
  });
});

test("tree reports each entry and ends with the summary", async () => {
  const events: ContentTreeEvent[] = [];
  const { summary } = await runAction(
    treeAction,
    { path: "." },
    { ...context, onTreeEvent: (event) => events.push(event) },
  );
  expect(events.filter(({ kind }) => kind === "entry")).toHaveLength(summary.emittedEntries);
  expect(events.at(-1)).toEqual({ kind: "summary", summary });
});

test("list rejects pagesOnly outside a Nest", async () => {
  const listing = runAction(listAction, { path: ".", pagesOnly: true }, { folder: dir });
  const error = await listing.catch((caught: unknown) => caught);
  if (!(error instanceof ActionInputError)) throw error;
  expect(error.problems.map(({ field }) => field)).toEqual(["pagesOnly"]);
});

/** Replaces the Nest's `files` folder. */
async function withFiles(files: Record<string, string>): Promise<void> {
  const root = join(context.nestRoot, "files");
  await rm(root, { recursive: true, force: true });
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

describe("search text", () => {
  test("reports each matching file as it finds it and returns them in the same order", async () => {
    const told: string[] = [];
    const { files, summary } = await runAction(
      searchTextAction,
      { text: "the" },
      { ...context, onFoundFile: ({ path }) => told.push(path) },
    );
    expect(told.length).toBeGreaterThan(1);
    expect(told).toEqual(files.map(({ path }) => path));
    expect(summary.matchedFiles).toBe(files.length);
    await answer(searchTextAction, { text: "the", types: ["page"] });
  });

  test("reports when maxMatches cuts the results short", async () => {
    const { files, summary } = await answer(searchTextAction, { text: "the", maxMatches: 1 });
    expect(files).toHaveLength(1);
    expect(summary.cutBy).toEqual(["matches"]);
  });

  test("rejects conflicting filters, invalid limits, and malformed patterns", async () => {
    const run = (input: z.input<typeof searchTextAction.input>) =>
      runAction(searchTextAction, input, context);
    await expect(run({ text: "a", name: "b", pattern: "*" })).rejects.toThrow(ActionInputError);
    await expect(run({ text: "a", maxMatches: 0 })).rejects.toThrow(ActionInputError);
    await expect(run({ text: "a", pattern: "[a*" })).rejects.toThrow(PathPatternError);
    const wrong = await run({ text: "(", regex: true }).catch((error: unknown) => error);
    expect(wrong).toBeInstanceOf(TextQueryError);
    expect(wrong).toMatchObject({ problem: "unclosed-parenthesis" });
  });

  test("limits file and match counts and shows lines around matches", async () => {
    await withFiles({ "a.txt": "one\ntwo\nthree\ntwo\n", "b.ts": "two\n", "c.txt": "two\n" });
    const folder = "files";
    const around = await answer(searchTextAction, {
      text: "two",
      files: { folder, include: ["*.txt"], exclude: ["c.*"] },
      before: 1,
      after: 1,
      maxMatchesPerFile: 1,
    });
    expect(around.files.map(({ path }) => path)).toEqual(["files/a.txt"]);
    expect(around.files[0]?.lines.map(({ text }) => text)).toEqual(["one", "two", "three"]);
    expect(around.summary.cutBy).toEqual(["matches-per-file"]);

    const first = await answer(searchTextAction, { text: "two", files: { folder }, maxFiles: 1 });
    expect(first.summary).toMatchObject({ matchedFiles: 1, cutBy: ["files"] });
    const exact = { text: "two", caseSensitive: true, files: { folder, include: ["*.TXT"] } };
    expect((await answer(searchTextAction, exact)).files).toEqual([]);
  });

  test("searches a hidden folder when `include` names it", async () => {
    await withFiles({ ".env": "beans\n", ".github/ci.yml": "beans\n", "plain.txt": "beans\n" });
    const pathsIn = async (include?: string[]) => {
      const files = { folder: "files", include };
      return (await answer(searchTextAction, { text: "beans", files })).files.map(
        ({ path }) => path,
      );
    };
    expect(await pathsIn()).toEqual(["files/plain.txt"]);
    expect(await pathsIn([".github/**", "*.txt"])).toEqual([
      "files/.github/ci.yml",
      "files/plain.txt",
    ]);
  });

  test("stops on cancellation or when a regex takes too long", async () => {
    await withFiles({ "slow.txt": `${"a".repeat(40)}!\n` });
    const files = { folder: "files" };
    const stopped = { ...context, signal: AbortSignal.abort() };
    const canceled = await runAction(searchTextAction, { text: "a", files }, stopped);
    expect(canceled.summary.cutBy).toEqual(["signal"]);
    const endless = { text: "^(a|a)+$", regex: true, files, maxTimeMs: 300 };
    const { summary } = await answer(searchTextAction, endless);
    expect(summary.cutBy.length).toBeGreaterThan(0);
  });

  test("rejects item filters and invalid file patterns", async () => {
    const run = (input: Partial<z.input<typeof searchTextAction.input>>) =>
      runAction(searchTextAction, { text: "a", files: { folder: "." }, ...input }, context);
    await expect(run({ types: ["page"] })).rejects.toThrow(ActionInputError);
    await expect(run({ name: "a" })).rejects.toThrow(ActionInputError);
    await expect(run({ files: { folder: ".", exclude: ["/a"] } })).rejects.toThrow("`/a`");
  });
});

describe("find files", () => {
  test("matches paths relative to the folder and returns file sizes", async () => {
    await withFiles({
      "garden/page.md": "Beans",
      "garden/old/notes.md": "",
      "src/cart.ts": "total",
      "src/Cart.md": "",
    });
    const paths = async (input: Omit<z.input<typeof findFilesAction.input>, "path">) =>
      (await answer(findFilesAction, { path: "files", ...input })).files.map(({ path }) => path);
    const { files, cutBy } = await answer(findFilesAction, { path: "files", pattern: "src/*.ts" });
    expect({ files, cutBy }).toEqual({
      files: [{ path: "files/src/cart.ts", size: 5 }],
      cutBy: null,
    });
    expect(await paths({ pattern: "*.md", exclude: ["old"] })).toEqual([
      "files/garden/page.md",
      "files/src/Cart.md",
    ]);
    expect(await paths({ pattern: "cart.*" })).toHaveLength(2);
    expect(await paths({ pattern: "cart.*", caseSensitive: true })).toEqual(["files/src/cart.ts"]);
    const limited = await answer(findFilesAction, { path: "files", pattern: "**", maxResults: 3 });
    expect(limited.files).toHaveLength(3);
    expect(limited.cutBy).toBe("results");
  });

  test("can show dotfiles but always skips `.nido` and `.git`", async () => {
    await withFiles({ ".env": "", ".github/ci.yml": "", ".github/.cache/x": "", "plain.txt": "" });
    const paths = async (pattern: string, hidden = context.hidden) => {
      const run = runAction(findFilesAction, { path: ".", pattern }, { ...context, hidden });
      return (await run).files.map(({ path }) => path);
    };
    expect(await paths("files/**")).toEqual(["files/plain.txt"]);
    expect(await paths("files/.github/**")).toEqual(["files/.github/ci.yml"]);
    expect(await paths("{files,.nido,.git}/**")).toEqual(["files/plain.txt"]);
    const all = { ...DEFAULT_HIDDEN_RULES, hideDotfiles: false };
    expect(await paths("**/.*", all)).toContain("files/.env");
    expect((await paths("**", all)).filter((path) => /^\.(nido|git)\//.test(path))).toEqual([]);
  });

  test("rejects invalid patterns and stops on cancellation", async () => {
    const input = { path: ".", pattern: "[a" };
    await expect(runAction(findFilesAction, input, context)).rejects.toThrow(PathPatternError);
    const signal = AbortSignal.abort();
    const canceled = runAction(
      findFilesAction,
      { path: ".", pattern: "*" },
      { ...context, signal },
    );
    expect(await canceled).toEqual({ files: [], unreadableFolders: 0, cutBy: "signal" });
  });
});

test("search returns a page with its snippet and rejects blank queries", async () => {
  await withFiles({ "beans/page.md": "---\ntitle: Beans\n---\nPlant in May.\n" });
  const { items } = await answer(searchAction, { query: "beans" });
  expect(items[0]).toMatchObject({ path: "files/beans", title: "Beans", snippet: "Plant in May." });
  const empty = runAction(searchAction, { query: " " }, context);
  expect(await empty.catch((error: unknown) => error)).toMatchObject({ problem: "empty" });
});
