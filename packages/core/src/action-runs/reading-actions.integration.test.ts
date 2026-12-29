import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { z } from "zod";
import type { ContentTreeEvent } from "../content/types.js";
import { buildSampleHome } from "../testing/sample-home.js";
import type { NestActionContext } from "./context.js";
import { ActionInputError, runAction, type Action } from "./define-action.js";
import { inspectAction } from "./inspect-action.js";
import { listAction } from "./list-action.js";
import { treeAction } from "./tree-action.js";

let dir = "";
let context: NestActionContext = { folder: "", nestRoot: "" };

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-reading-actions-"));
  const home = await buildSampleHome(dir, { variant: "demo" });
  const nestRoot = home.nests[0]!.path;
  await writeFile(join(nestRoot, "resources/broken.nido-ref"), "schema: nido.reference.v1\n");
  context = { folder: nestRoot, nestRoot };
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
