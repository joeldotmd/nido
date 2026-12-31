import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withNestTurns } from "../content/nest-turns.js";
import { executeContentTransfer } from "../content/transfer-execution.js";
import { planContentTransfer } from "../content/transfer-plan.js";
import { killedUndo } from "../testing/killed-undo.js";
import { createId } from "../utils/id.js";
import type { ActionTurn } from "./context.js";
import { runAction } from "./define-action.js";
import { undoAction, undoRecoverAction } from "./undo-actions.js";

let home = "";
let one = "";
let two = "";
let turns: ActionTurn[] = [];

beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), "nido-undo-actions-")));
  one = join(home, "nests/one");
  two = join(home, "nests/two");
  turns = [];
  const nests = ["one", "two"].map((slug) => ({ id: createId(), slug, path: `nests/${slug}` }));
  await mkdir(join(home, ".nido"));
  await writeFile(join(home, ".nido/home.json"), JSON.stringify({ version: 1, nests }));
  for (const { id, slug, path } of nests) {
    await mkdir(join(home, path, ".nido"), { recursive: true });
    const metadata = { version: 1, id, displayName: slug, purpose: "personal" };
    await writeFile(join(home, path, ".nido/nest.json"), JSON.stringify(metadata));
    await writeFile(join(home, path, `${slug}.md`), `# ${slug}\n`);
  }
});

afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

async function move(from: string, path: string, to: string, target: string): Promise<string> {
  const plan = await planContentTransfer("move", from, path, to, target);
  const approval = { confirmed: true, planId: plan.id, authority: "local-cli" } as const;
  expect((await executeContentTransfer(plan, approval)).status).toBe("complete");
  return plan.id;
}

/** Use Core to wait in each Nest without the API queue. */
function inTurn(nestRoot: string) {
  return <T>(turn: ActionTurn, task: () => Promise<T>): Promise<T> => {
    turns.push(turn);
    if (turn.kind !== "alone") throw new Error("Expected the turn to be alone");
    const own = { nestRoot, turn: { kind: "alone" as const, paths: turn.paths() } };
    const other = turn.other && {
      nestRoot: turn.other.nestRoot,
      turn: { kind: "alone" as const, paths: turn.other.paths() },
    };
    return withNestTurns(other ? [own, other] : [own], { what: "change" }, task);
  };
}

const context = (nestRoot: string) => ({
  folder: nestRoot,
  nestRoot,
  homePath: home,
  authority: "local-cli" as const,
  inTurn: inTurn(nestRoot),
});

const named = (turn: ActionTurn | undefined) =>
  turn?.kind === "alone" && {
    paths: turn.paths(),
    other: turn.other && { nestRoot: turn.other.nestRoot, paths: turn.other.paths() },
  };

const text = (root: string, path: string) => readFile(join(root, path), "utf8");

describe("undo", () => {
  test("takes one exclusive turn for both paths of a move within one Nest", async () => {
    const changeId = await move(one, "one.md", one, "moved.md");

    const undone = await runAction(undoAction, { changeId }, context(one));

    expect(undoAction.output.parse(undone)).toEqual(undone);
    expect(undone).toMatchObject({ undid: changeId, steps: [{ action: "move", to: "one.md" }] });
    expect(turns.map(named)).toEqual([{ paths: ["moved.md", "one.md"], other: undefined }]);
  });

  test("takes turns in both Nests so undos in opposite directions both finish", async () => {
    const there = await move(one, "one.md", two, "from-one.md");
    const back = await move(two, "two.md", one, "from-two.md");

    const undone = await Promise.all([
      runAction(undoAction, { changeId: there }, context(one)),
      runAction(undoAction, { changeId: back }, context(two)),
    ]);

    for (const answer of undone) expect(undoAction.output.parse(answer)).toEqual(answer);
    expect(turns.map(named)).toContainEqual({
      paths: ["one.md"],
      other: { nestRoot: two, paths: ["from-one.md"] },
    });
    expect(turns.map(named)).toContainEqual({
      paths: ["two.md"],
      other: { nestRoot: one, paths: ["from-two.md"] },
    });
    expect([await text(one, "one.md"), await text(two, "two.md")]).toEqual(["# one\n", "# two\n"]);
  });

  test("waits for all uploads if the change record is missing or unreadable", async () => {
    const run = runAction(undoAction, { changeId: createId() }, context(one));

    expect(await run.catch((error: unknown) => error)).toMatchObject({ code: "not-found" });
    expect(turns.map(named)).toEqual([{ paths: undefined, other: undefined }]);
  });
});

describe("undo recover", () => {
  test("holds both Nests while finishing an undo interrupted mid-move", async () => {
    const changeId = await move(one, "one.md", two, "from-one.md");
    const id = await killedUndo(one, changeId, { homePath: home, at: "copyFileExclusive" });

    const recovered = await runAction(undoRecoverAction, { id }, context(one));

    expect(undoRecoverAction.output.parse(recovered)).toEqual(recovered);
    expect(recovered).toMatchObject({ id, undid: changeId, steps: [{ to: "one.md" }] });
    expect(turns.map(named)).toEqual([
      { paths: undefined, other: { nestRoot: two, paths: undefined } },
    ]);
    expect(await text(one, "one.md")).toBe("# one\n");
    expect(await readdir(two)).not.toContain("from-one.md");
  }, 60_000);

  test("returns null if no unfinished undo in this Nest has the ID", async () => {
    const changeId = await move(one, "one.md", one, "moved.md");
    expect(await runAction(undoRecoverAction, { id: changeId }, context(one))).toBeNull();
    expect(undoRecoverAction.output.parse(null)).toBeNull();
    expect(await text(one, "moved.md")).toBe("# one\n");
  });
});
