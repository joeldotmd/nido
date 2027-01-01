import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  ContentTransferExecutionResult,
  ContentTransferPlan,
} from "../content/transfer-types.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { executeContentTransfer } from "../content/transfer-execution.js";
import type { ActionTurn } from "./context.js";
import { ActionInputError, runAction } from "./define-action.js";
import { copyAction, copyPreviewAction, moveAction, movePreviewAction } from "./move-actions.js";
import { recoverAction, recoverListAction } from "./recover-actions.js";

let nest = "";
let turns: ActionTurn[] = [];
const plans = new Map<string, ContentTransferPlan>();

beforeEach(async () => {
  nest = await realpath(await mkdtemp(join(tmpdir(), "nido-move-actions-")));
  await mkdir(join(nest, ".nido"));
  await mkdir(join(nest, "archive"));
  await writeFile(join(nest, "notes.md"), "# Notes\n");
  await writeFile(join(nest, "index.md"), "[[notes]] and [Notes](notes.md)\n");
  turns = [];
  plans.clear();
});

afterEach(async () => {
  await rm(nest, { recursive: true, force: true });
});

const previewContext = () => ({
  folder: nest,
  keepPlan: (plan: ContentTransferPlan) => void plans.set(plan.id, plan),
});

const runContext = () => ({
  folder: nest,
  nestRoot: nest,
  keptPlan: (id: string) => plans.get(id),
  confirmed: true as const,
  authority: "local-cli" as const,
  inTurn: (turn: ActionTurn, task: () => Promise<ContentTransferExecutionResult>) => {
    turns.push(turn);
    return task();
  },
});

const paths = () => turns.map((turn) => turn.kind === "alone" && turn.paths());

describe("previews and runs", () => {
  test("moves the file and updates links to it in one exclusive turn", async () => {
    const preview = await runAction(
      movePreviewAction,
      { from: "notes.md", to: "archive/notes.md" },
      previewContext(),
    );
    expect(movePreviewAction.output.parse(preview)).toEqual(preview);
    expect(preview).toMatchObject({ status: "ready", to: "archive/notes.md", conflicts: [] });
    expect(preview.review?.files.map(({ path }) => path)).toEqual(["index.md"]);
    expect(await readdir(join(nest, "archive"))).toEqual([]);

    const result = await runAction(moveAction, { previewId: preview.id }, runContext());
    expect(moveAction.output.parse(result)).toEqual(result);
    expect(result).toMatchObject({ status: "complete", id: preview.id });
    expect(paths()).toEqual([["notes.md", "archive/notes.md"]]);
    expect(await readFile(join(nest, "index.md"), "utf8")).toContain("(archive/notes.md)");
  });

  test("requests a turn only for the destination when copying from outside the Nest", async () => {
    const outside = await realpath(await mkdtemp(join(tmpdir(), "nido-move-outside-")));
    try {
      await writeFile(join(outside, "list.txt"), "milk\n");
      const preview = await runAction(
        copyPreviewAction,
        { from: "list.txt", to: "archive/list.txt" },
        { ...previewContext(), sourceFolder: outside },
      );
      const result = await runAction(copyAction, { previewId: preview.id }, runContext());
      expect(copyAction.output.parse(result)).toEqual(result);
      expect(paths()).toEqual([["archive/list.txt"]]);
      expect(await readFile(join(nest, "archive/list.txt"), "utf8")).toBe("milk\n");
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  test("reports the missing destination folder and skips the link review", async () => {
    const preview = await runAction(
      movePreviewAction,
      { from: "notes.md", to: "trips/notes.md" },
      previewContext(),
    );
    expect(movePreviewAction.output.parse(preview)).toEqual(preview);
    expect(preview).toMatchObject({
      status: "conflict",
      conflicts: [{ code: "target-parent-missing", path: "trips" }],
      review: null,
    });
  });

  test("rejects missing or mismatched plans before requesting a turn", async () => {
    const preview = await runAction(
      copyPreviewAction,
      { from: "notes.md", to: "archive/notes.md" },
      previewContext(),
    );
    const context = runContext();
    const other = { ...context, keptPlan: () => plans.get(preview.id) };
    await expect(runAction(copyAction, { previewId: "unknown" }, context)).rejects.toThrow();
    await expect(runAction(copyAction, { previewId: "other" }, other)).rejects.toThrow();
    await expect(runAction(moveAction, { previewId: preview.id }, context)).rejects.toThrow();
    expect(turns).toEqual([]);
    expect(await readdir(join(nest, "archive"))).toEqual([]);
  });

  test("rejects confirmation in the move input", async () => {
    const input = { previewId: "any", confirmed: true };
    await expect(runAction(moveAction, input, runContext())).rejects.toThrow(ActionInputError);
    expect(turns).toEqual([]);
  });

  test("blocks the move if the source changes after the preview", async () => {
    const preview = await runAction(
      movePreviewAction,
      { from: "notes.md", to: "archive/notes.md" },
      previewContext(),
    );
    await writeFile(join(nest, "notes.md"), "# Changed\n");
    const result = await runAction(moveAction, { previewId: preview.id }, runContext());
    expect(moveAction.output.parse(result)).toEqual(result);
    expect(result).toMatchObject({
      status: "blocked",
      conflicts: expect.arrayContaining([expect.objectContaining({ reason: "source-changed" })]),
    });
    expect(await readFile(join(nest, "notes.md"), "utf8")).toBe("# Changed\n");
  });
});

describe("recovery", () => {
  test("asks the queue to wait for all uploads before finishing a stopped move", async () => {
    const preview = await runAction(
      movePreviewAction,
      { from: "notes.md", to: "archive/notes.md" },
      previewContext(),
    );
    const fs = {
      ...nodeFileSystem,
      removeFile: async (path: string) => {
        if (path === join(nest, "notes.md")) throw new Error("stopped");
        return nodeFileSystem.removeFile(path);
      },
    };
    const stopped = await runAction(
      moveAction,
      { previewId: preview.id },
      {
        ...runContext(),
        execute: (plan, approval) => executeContentTransfer(plan, approval, { fs }),
      },
    );
    expect(moveAction.output.parse(stopped)).toEqual(stopped);
    expect(stopped).toMatchObject({ status: "interrupted", recovery: "required" });

    const context = { folder: nest, nestRoot: nest };
    const list = await runAction(recoverListAction, {}, context);
    expect(recoverListAction.output.parse(list)).toEqual(list);
    expect(list.transfers.transfers).toEqual([
      expect.objectContaining({ id: preview.id, recovery: "finish" }),
    ]);

    turns = [];
    const result = await runAction(recoverAction, { id: preview.id }, runContext());
    expect(recoverAction.output.parse(result)).toEqual(result);
    expect(result).toMatchObject({ status: "complete", recovered: true });
    expect(paths()).toEqual([undefined]);
    expect(await readdir(join(nest, "archive"))).toEqual(["notes.md"]);
  });
});

describe("moves into a Nest", () => {
  let source = "";

  beforeEach(async () => {
    source = await realpath(await mkdtemp(join(tmpdir(), "nido-move-actions-source-")));
    await mkdir(join(source, ".nido"));
    await writeFile(join(source, "there.md"), "# There\n");
  });

  afterEach(async () => {
    await rm(source, { recursive: true, force: true });
  });

  const others = () =>
    turns.map(
      (turn) =>
        turn.kind === "alone" &&
        turn.other && { nestRoot: turn.other.nestRoot, paths: turn.other.paths() },
    );

  const preview = (sourceFolder: string) =>
    runAction(
      movePreviewAction,
      { from: "there.md", to: "archive/there.md" },
      { ...previewContext(), sourceFolder },
    );

  test("a move and its recovery name both Nests, but only the move names paths", async () => {
    const { id } = await preview(source);
    const fs = {
      ...nodeFileSystem,
      removeFile: async (path: string) => {
        if (path === join(source, "there.md")) throw new Error("stopped");
        return nodeFileSystem.removeFile(path);
      },
    };
    const stopped = await runAction(
      moveAction,
      { previewId: id },
      {
        ...runContext(),
        execute: (plan, approval) => executeContentTransfer(plan, approval, { fs }),
      },
    );
    expect(stopped).toMatchObject({ status: "interrupted", recovery: "required" });
    expect(paths()).toEqual([["archive/there.md"]]);
    expect(others()).toEqual([{ nestRoot: source, paths: ["there.md"] }]);

    turns = [];
    const result = await runAction(recoverAction, { id }, runContext());
    expect(result).toMatchObject({ status: "complete", recovered: true });
    expect(paths()).toEqual([undefined]);
    expect(others()).toEqual([{ nestRoot: source, paths: undefined }]);
  });

  test("a move from outside every Nest names only the destination Nest", async () => {
    await rm(join(source, ".nido"), { recursive: true });
    const { id } = await preview(source);
    await runAction(moveAction, { previewId: id }, runContext());
    expect(paths()).toEqual([["archive/there.md"]]);
    expect(others()).toEqual([undefined]);
  });
});
