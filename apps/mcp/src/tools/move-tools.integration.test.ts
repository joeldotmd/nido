import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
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
import {
  createId,
  executeContentTransfer,
  planContentTransfer,
  takeNestTurn,
  type IdMap,
} from "@nido/core";
import { buildSampleHome, nodeFileSystem, writeGitRepository } from "@nido/core/testing";
import type { z } from "zod";
import {
  createMoveTools,
  finishTransferTool,
  listUnfinishedTransfersTool,
  renamePageTool,
} from "./index.js";
import type { Tool, ToolContext } from "./tool.js";

// Allow extra time for each move to start a process on a busy machine.
setDefaultTimeout(60_000);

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

describe("list_unfinished_transfers and finish_transfer", () => {
  const list = async (path?: string) => run(listUnfinishedTransfersTool, { nest: path });
  const finish = (id: string, context?: Partial<ToolContext>) =>
    run(finishTransferTool, { id }, context);
  const recordOf = (id: string) => join(nest, `.nido/transactions/transfers/${id}.json`);

  /** Simulate a transfer that stops after copying by blocking cleanup. */
  async function stoppedTransfer(operation: "move" | "copy") {
    const inNest = (path: string) => path.slice(nest.length + 1);
    const { from, to } = beans();
    const plan = await planContentTransfer(operation, nest, inNest(from), nest, inNest(to));
    let atCopying = "";
    const fs = {
      ...nodeFileSystem,
      copyFileExclusive: async (source: string, target: string) => {
        atCopying = await readFile(recordOf(plan.id), "utf8");
        await nodeFileSystem.copyFileExclusive!(source, target);
      },
      removeFile: async (path: string) => {
        if (path === from || path === recordOf(plan.id)) throw new Error("stopped");
        await nodeFileSystem.removeFile!(path);
      },
    };
    await executeContentTransfer(
      plan,
      { confirmed: true, planId: plan.id, authority: "local-cli" },
      { fs },
    );
    const { id } = plan;
    /** Simulate an interruption during copying by clearing the runner in the saved record. */
    const backToCopying = async () => {
      const record: unknown = JSON.parse(atCopying);
      const copied = { runner: null, createdTargetPaths: ["."] };
      await writeFile(recordOf(id), JSON.stringify({ ...Object(record), ...copied }));
    };
    return { id, backToCopying };
  }

  test("completes a move that stopped", async () => {
    const { id } = await stoppedTransfer("move");
    const [entry, ...others] = (await list(area)).transfers;
    expect(others).toEqual([]);
    expect(entry).toMatchObject({
      id,
      operation: "move",
      ...beans(),
      running: false,
      message: "`finish_transfer` will complete the move.",
    });
    const answer = await finish(id);
    expect(answer).toMatchObject({
      status: "complete",
      changeId: id,
      links: "2 updated in 1 file",
    });
    expect(await exists(beans().from)).toBe(false);
    expect(await finish(id)).toEqual(answer);
    expect(await move(id)).toEqual(answer);
    expect(await list()).toEqual({ transfers: [] });
  });

  test("removes partial copies after an interruption", async () => {
    const { id, backToCopying } = await stoppedTransfer("copy");
    expect((await list()).transfers[0]?.message).toBe("`finish_transfer` will complete the copy.");
    await backToCopying();
    expect((await list()).transfers[0]?.message).toBe(
      "`finish_transfer` will remove the copied files and list any it keeps.",
    );
    expect(await finish(id)).toEqual({
      status: "rolled-back",
      id,
      ...beans(),
      message:
        "The copy stopped before it was complete. The copied files were removed. Tell the user the copy didn't finish.",
    });
    expect(await exists(beans().from)).toBe(true);
    expect(await exists(beans().to)).toBe(false);
  });

  test("keeps a copied file when its original is gone", async () => {
    const { id, backToCopying } = await stoppedTransfer("copy");
    await backToCopying();
    await rm(beans().from);
    expect(await finish(id)).toMatchObject({
      status: "rolled-back",
      kept: [`Kept \`${beans().to}\` because its original was changed or moved.`],
      message:
        "The copy stopped before it was complete. One copied file was kept at the destination. Tell the user which file was kept.",
    });
    expect(await exists(beans().to)).toBe(true);
  });

  test("reports transfer errors and invalid Nest paths", async () => {
    const unknown = createId();
    for (const id of ["../../x", unknown])
      expect(await failure(finish(id))).toBe(
        `Unable to finish transfer \`${id}\`: no unfinished move or copy has this ID. Use \`list_unfinished_transfers\` to check the ID.`,
      );
    await writeFile(recordOf(unknown), "{");
    try {
      const unreadable = {
        path: recordOf(unknown),
        message: `Unable to read the transfer record at \`${recordOf(unknown)}\`. Tell the user which record you couldn't read.`,
      };
      expect(await list(nest)).toEqual({ transfers: [], unreadable: [unreadable] });
      expect(await failure(finish(unknown))).toBe(
        `Unable to finish transfer \`${unknown}\`: the record at \`${recordOf(unknown)}\` couldn't be read. Tell the user which record you couldn't read.`,
      );
    } finally {
      await rm(recordOf(unknown));
    }
    expect(await failure(list(dir))).toBe(
      `Unable to list unfinished transfers: \`${dir}\` isn't in any of the user's Nests. Use \`list_roots\` to see the user's Nests.`,
    );
    expect(await failure(list("garden"))).toBe(
      "Unable to list unfinished transfers: the path is relative. Give an absolute path that starts with a Nest's path from `list_roots`.",
    );

    const { id } = await stoppedTransfer("move");
    const held = await takeNestTurn(nest, { kind: "alone" }, { what: "change" });
    try {
      expect(await failure(finish(id, { maxWaitMs: 1_000 }))).toBe(
        `Unable to finish transfer \`${id}\`: another change is still running in this Nest. Try again in a moment.`,
      );
    } finally {
      await held.release();
    }
    expect((await finish(id)).status).toBe("complete");
  });
});

describe("rename_page", () => {
  const rename = (path: string, title: string, context?: Partial<ToolContext>) =>
    run(renamePageTool, { path, title }, context);
  const pageFile = (name: string) => join(area, name, "page.md");

  async function makePage(name: string, head = `title: ${name}`) {
    await mkdir(join(area, name));
    await writeFile(pageFile(name), `---\n${head}\n---\n`);
  }

  test("renames the page and its folder, and updates links", async () => {
    const id = createId();
    await makePage(
      "garden",
      `title: Garden\nnido:\n  schema: nido.page.v1\n  id: ${id}\n  name: garden\n  role: project`,
    );
    await writeFile(join(area, "home.md"), "See [it](garden/page.md).\n");
    const app = { id: createId(), name: "Claude" };
    const answer = await rename(join(area, "garden"), "Kitchen Garden", { app });
    expect(answer).toMatchObject({
      path: pageFile("kitchen-garden"),
      page: { kind: "project", title: "Kitchen Garden", id },
    });
    expect(await exists(join(area, "garden"))).toBe(false);
    expect(await readFile(join(area, "home.md"), "utf8")).toBe(
      "See [it](kitchen-garden/page.md).\n",
    );
    const records = join(nest, ".nido/audit/transfers");
    const names = await readdir(records);
    const record = names.find((name) => name.includes(answer.changeId)) ?? "";
    expect(JSON.parse(await readFile(join(records, record), "utf8"))).toMatchObject({
      sender: { kind: "connection", ...app },
    });

    // A case-only rename via `page.md` leaves the folder name unchanged.
    expect(await rename(answer.path, "KITCHEN garden")).toMatchObject({
      path: answer.path,
      page: { title: "KITCHEN garden", id },
    });
  });

  test("adds a number when the folder name is taken", async () => {
    await makePage("garden");
    await makePage("shed");
    expect(await rename(pageFile("shed"), "Garden")).toMatchObject({
      path: pageFile("garden-2"),
      page: { title: "Garden" },
    });
  });

  test("says why it can't rename a page", async () => {
    await makePage("garden");
    await symlink(join(area, "done"), join(area, "garden/link"), "junction");
    const repository = join(area, "code");
    await writeGitRepository(repository);
    await writeFile(join(repository, "page.md"), "# Code\n");
    const outside = join(dir, "outside.md");
    await writeFile(outside, "");
    const garden = join(area, "garden");
    const cases: [path: string, title: string, reason: string][] = [
      [
        join(area, "gone"),
        "X",
        "the page couldn't be found. Use `list_directory` to list the parent folder.",
      ],
      [
        join(area, "done"),
        "X",
        "this item isn't a page. Use `preview_move` to rename a file or folder.",
      ],
      [
        beans().from,
        "X",
        "this page is a single Markdown file. Use `edit_file` to change its title or `preview_move` to rename the file.",
      ],
      [garden, " ", "the title is empty. Give a `title`."],
      [garden, "CON", "`con` is a reserved name on Windows. Give a different `title`."],
      [
        garden,
        "Shed",
        `this folder contains a symlink at \`${join(garden, "link")}\`. The original title was restored. Tell the user which page you couldn't rename.`,
      ],
      [
        outside,
        "X",
        "this page isn't in any of the user's Nests. Use `list_roots` to see the user's Nests.",
      ],
      [
        join(repository, "page.md"),
        "X",
        "this tool can't rename pages in a repository. Tell the user what to rename and what to call it so they can do it themselves.",
      ],
      [
        "garden",
        "X",
        "the path is relative. Give an absolute path that starts with a Nest's path from `list_roots`.",
      ],
      [nest, "X", "this item isn't a page. Use `preview_move` to rename a file or folder."],
    ];
    for (const [path, title, reason] of cases)
      expect(await failure(rename(path, title))).toBe(`Unable to rename \`${path}\`: ${reason}`);
    expect(await readFile(pageFile("garden"), "utf8")).toContain("title: garden");

    const held = await takeNestTurn(nest, { kind: "alone" }, { what: "change" });
    try {
      expect(await failure(rename(garden, "Shed", { maxWaitMs: 1_000 }))).toBe(
        `Unable to rename \`${garden}\`: another change is still running in this Nest. Nothing was changed. Try again in a moment.`,
      );
    } finally {
      await held.release();
    }
  });
});
