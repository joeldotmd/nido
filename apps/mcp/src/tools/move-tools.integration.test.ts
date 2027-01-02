import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { takeNestTurn, type IdMap } from "@nido/core";
import { buildSampleHome, writeGitRepository } from "@nido/core/testing";
import type { z } from "zod";
import { createMoveTools } from "./index.js";
import type { Tool, ToolContext } from "./tool.js";

let dir = "";
let homePath = "";
let nest = "";
let otherNest = "";
let area = "";
let count = 0;
const idMaps = new Map<string, IdMap>();
let tools = createMoveTools();

beforeAll(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "nido-mcp-moves-")));
  const home = await buildSampleHome(dir, { variant: "full" });
  homePath = home.homePath;
  nest = home.nests[0]!.path;
  otherNest = home.nests[1]!.path;
});

afterAll(() => rm(dir, { recursive: true, force: true }));

beforeEach(async () => {
  tools = createMoveTools();
  area = join(nest, `area-${++count}`);
  await mkdir(join(area, "done"), { recursive: true });
  await writeFile(join(area, "beans.md"), "# Beans\n");
  await writeFile(
    join(area, "plan.md"),
    "Plant [beans](beans.md).\nThen [beans](beans.md) again.\n",
  );
});

async function run<Input extends z.ZodType, Output extends z.ZodType>(
  tool: Tool<Input, Output>,
  input: z.input<Input>,
  context: Partial<ToolContext> = {},
): Promise<z.output<Output>> {
  const { answer } = await tool.run(tool.input.parse(input), {
    folder: dir,
    findHome: async () => homePath,
    idMaps,
    foundPages: new Map(),
    ...context,
  });
  const clean: unknown = JSON.parse(JSON.stringify(answer));
  expect<unknown>(tool.output.parse(clean)).toEqual(clean);
  return answer;
}

type PreviewInput = z.input<typeof tools.previewMoveTool.input>;
const preview = (input: PreviewInput, context?: Partial<ToolContext>) =>
  run(tools.previewMoveTool, input, context);
const move = (id: string | undefined, context?: Partial<ToolContext>) =>
  run(tools.runMoveTool, { id: id ?? "" }, context);
const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );
const exists = (path: string) =>
  lstat(path).then(
    () => true,
    () => false,
  );
const beans = () => ({ from: join(area, "beans.md"), to: join(area, "done/beans.md") });

describe("preview_move", () => {
  test("lists links and changes nothing", async () => {
    const answer = await preview({ ...beans(), showEdits: true });
    expect(answer).toMatchObject({
      status: "ready",
      ...beans(),
      links: "2 to update in 1 file: 1 staying",
      files: [
        {
          path: join(area, "plan.md"),
          edits: [
            { line: 1, before: "[beans](beans.md)", after: "[beans](done/beans.md)" },
            { line: 2, before: "[beans](beans.md)", after: "[beans](done/beans.md)" },
          ],
        },
      ],
    });
    expect(await exists(beans().from)).toBe(true);
    expect((await preview(beans())).files?.[0]?.edits).toBeUndefined();
  });

  test("explains name conflicts, missing paths, and symlinks", async () => {
    await writeFile(beans().to, "old\n");
    const taken = await preview(beans());
    expect(taken).toMatchObject({
      status: "conflict",
      conflicts: [
        {
          code: "target-exists",
          path: beans().to,
          message:
            'A file with this name already exists in that location. Ask the user whether to add a number to the new name (`ifTaken: "keep-both"`) or move the existing file to the trash (`ifTaken: "replace"`). Never choose `replace` yourself.',
        },
      ],
    });
    const both = await preview({ ...beans(), ifTaken: "keep-both" });
    expect(both.status).toBe("ready");
    expect(both.to).not.toBe(beans().to);
    const gone = await preview({ from: join(area, "gone.md"), to: join(area, "new.md") });
    expect(gone.conflicts?.[0]?.message).toBe(
      "The path wasn't found. Use `list_directory` to list the parent folder.",
    );
    const noFolder = await preview({ ...beans(), to: join(area, "missing/beans.md") });
    expect(noFolder.conflicts?.[0]?.message).toContain("Create it with `create_folder` first.");
    await symlink(beans().from, join(area, "link.md"));
    const link = await preview({ from: join(area, "link.md"), to: join(area, "done/link.md") });
    expect(link.conflicts?.[0]?.message).toContain("Symlinks can't be moved with this tool.");
  });

  test("refuses repositories, relative paths, and paths outside the Nests", async () => {
    const repository = "can't move items into, out of, or within a repository.";
    const inside = join(area, "shop");
    await writeGitRepository(inside);
    await writeFile(join(inside, "a.md"), "a\n");
    const reasonFor = (from: string, to: string) => failure(preview({ from, to }));
    expect(await reasonFor(inside, join(area, "done/shop"))).toContain(repository);
    expect(await reasonFor(join(inside, "a.md"), join(area, "a.md"))).toContain(repository);
    expect(await reasonFor(beans().from, join(inside, "beans.md"))).toContain(repository);
    expect(await reasonFor(area, join(nest, `moved-${count}`))).toContain(repository);
    expect(await reasonFor("beans.md", beans().to)).toContain("the path is relative.");
    expect(await reasonFor(beans().from, join(dir, "beans.md"))).toContain(
      `\`${join(dir, "beans.md")}\` isn't in any of the user's Nests.`,
    );
  });

  test("a repeat call gets the preview after the first call times out", async () => {
    const first = await preview(beans(), { maxWaitMs: 0 });
    expect(first).toEqual({
      status: "checking",
      ...beans(),
      message:
        "The move is still being checked. Call `preview_move` again with the same input for the result.",
    });
    expect((await preview(beans())).status).toBe("ready");
  });
});

describe("run_move", () => {
  test("runs the move only once across concurrent and repeated calls", async () => {
    const { id } = await preview(beans());
    const [one, two] = await Promise.all([move(id), move(id)]);
    expect(one).toMatchObject({
      status: "complete",
      changeId: id,
      ...beans(),
      links: "2 updated in 1 file",
    });
    expect(two).toEqual(one);
    expect(await move(id)).toEqual(one);
    expect(await readFile(join(area, "plan.md"), "utf8")).toContain("done/beans.md");
    expect(await exists(beans().from)).toBe(false);
  });

  test("a new connection gets the result from the move's record", async () => {
    const { id } = await preview(beans());
    const app = { id: "app-1", name: "garden-app" };
    const first = await move(id, { app });
    tools = createMoveTools();
    expect(await move(id)).toEqual(first);
    const record: unknown = JSON.parse(
      await readFile(join(nest, `.nido/audit/transfers/${id}.json`), "utf8"),
    );
    expect(record).toMatchObject({ sender: { kind: "connection", ...app } });
  });

  test("blocks the move if the source changed after the preview", async () => {
    const { id } = await preview(beans());
    await writeFile(beans().from, "# Peas\n");
    expect(await move(id)).toEqual({
      status: "blocked",
      id,
      ...beans(),
      conflicts: [
        {
          code: "stale-source",
          path: beans().from,
          message: `\`${beans().from}\` changed since the preview.`,
        },
      ],
      message: `Unable to move \`${beans().from}\`: something changed since the preview. Check \`conflicts\` and preview the move again.`,
    });
    expect(await exists(beans().from)).toBe(true);
  });

  test("moves the existing item to the trash on replacement", async () => {
    await writeFile(beans().to, "old\n");
    const { id } = await preview({ ...beans(), ifTaken: "replace" });
    const answer = await move(id);
    expect(answer).toMatchObject({
      status: "complete",
      replaced: { name: "beans.md", path: beans().to },
    });
    tools = createMoveTools();
    expect(await move(id)).toEqual(answer);
  });

  test("rejects invalid and unknown preview IDs", async () => {
    for (const id of ["../../x", "", "0199f3a2-0000-7000-8000-000000000009"])
      expect(await failure(move(id))).toBe(
        "No matching move preview found. Preview the move again.",
      );
  });

  test("reuses the preview after a timeout or cancellation while waiting for a turn", async () => {
    const { id } = await preview(beans());
    const held = await takeNestTurn(nest, { kind: "alone" }, { what: "change" });
    try {
      expect(await failure(move(id, { maxWaitMs: 1_000 }))).toBe(
        `Unable to move \`${beans().from}\`: another change is still running in this Nest. Nothing was changed. Try again in a moment.`,
      );
      const call = new AbortController();
      const canceled = failure(move(id, { signal: call.signal }));
      await Bun.sleep(700);
      call.abort();
      await canceled;
    } finally {
      await held.release();
    }
    expect(await exists(beans().from)).toBe(true);
    expect((await move(id)).status).toBe("complete");
  });

  test("moves between Nests in both directions at once", async () => {
    await writeFile(join(otherNest, `peas-${count}.md`), "# Peas\n");
    const there = await preview({ ...beans(), to: join(otherNest, `beans-${count}.md`) });
    const back = await preview({
      from: join(otherNest, `peas-${count}.md`),
      to: join(area, "peas.md"),
    });
    const answers = await Promise.all([move(there.id), move(back.id)]);
    expect(answers.map(({ status }) => status)).toEqual(["complete", "complete"]);
    expect(await readdir(area)).toContain("peas.md");
    tools = createMoveTools();
    expect(await move(there.id)).toEqual(answers[0]);
  });
});
