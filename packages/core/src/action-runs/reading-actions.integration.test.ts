import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { z } from "zod";
import { refreshNestCatalog } from "../content/catalog.js";
import { moveToTrash } from "../content/trash.js";
import { ContentInspectError, type ContentTreeEvent } from "../content/types.js";
import { buildSampleHome } from "../testing/sample-home.js";
import { createId } from "../utils/id.js";
import type { NestActionContext } from "./context.js";
import { ActionInputError, runAction, type Action } from "./define-action.js";
import { inspectAction } from "./inspect-action.js";
import { listAction } from "./list-action.js";
import { findAction, pagesAction, projectsAction } from "./nest-actions.js";
import { readAction } from "./read-action.js";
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
      modes: ["collection", "page", "contents", "source"],
    });
    expect((await answer(findAction, { name: "book-club" })).items).toEqual([collection]);
    const groups = await answer(pagesAction, {});
    expect(groups.flatMap(({ pages }) => pages)).toContainEqual(collection);
    expect((await answer(projectsAction, {})).items).toContainEqual(collection);
  });
});

describe("read", () => {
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
