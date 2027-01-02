// `change-process.ts` starts a separate process so a move can finish after the MCP server exits.
// Interrupting a move can leave files in both locations.
import { createInterface } from "node:readline";
import {
  moveAction,
  pageFromFileAction,
  recoverAction,
  refreshNestCatalog,
  renameAction,
  runAction,
} from "@nido/core";
import { ChangeWorkSchema, nestsOf, type ChangeReport, type ChangeWork } from "./change-work.js";
import { NestBusyError, turnsIn } from "./nest-turn.js";
import { changeError } from "./tools/change-error.js";
import { moveError } from "./tools/move-conflicts.js";
import { renameError } from "./tools/rename-error.js";

/** Keep running if the server exits and closes the pipe. */
process.stdout.on("error", () => undefined);

const report = (sent: ChangeReport) =>
  new Promise<void>((resolve) => {
    process.stdout.once("error", () => resolve());
    process.stdout.write(`${JSON.stringify(sent)}\n`, () => resolve());
  });

const calledOff = new AbortController();
const lines = createInterface({ input: process.stdin });
const received = new Promise<string | null>((resolve) => {
  lines.once("line", resolve);
  // If the server disconnects or cancels, stop waiting for a turn. Let active changes finish.
  lines.once("close", () => {
    resolve(null);
    calledOff.abort();
  });
});

function run(work: ChangeWork, onStart: () => void): Promise<unknown> {
  const { nestRoot, startBy } = work;
  const takeTurn = turnsIn({
    nestRoot,
    signal: calledOff.signal,
    maxWaitMs: Math.max(1, startBy - Date.now()),
  });
  const inTurn: typeof takeTurn = (turn, task) =>
    takeTurn(turn, () => {
      onStart();
      return task();
    });
  const context = { folder: nestRoot, nestRoot, inTurn };
  switch (work.action) {
    case "move":
      return runAction(moveAction, work.input, {
        ...context,
        keptPlan: () => work.plan,
        confirmed: true,
        authority: "local-scripted",
        sender: work.sender,
      });
    case "recover":
      return runAction(recoverAction, work.input, context);
    case "rename":
      return runAction(renameAction, work.input, {
        ...context,
        naming: work.naming,
        authority: "local-scripted",
        sender: work.sender,
      });
    case "page from file":
      return runAction(pageFromFileAction, work.input, { ...context, naming: work.naming });
  }
}

async function failure(work: ChangeWork, error: unknown): Promise<string> {
  switch (work.action) {
    case "move":
      return moveError(work.plan, error).message;
    case "recover":
      // `finish_transfer` answers from the transfer's record instead.
      return error instanceof Error ? error.message : String(error);
    case "rename":
      return (await renameError(work.givenPath, error)).message;
    case "page from file": {
      const page = { operation: "create", item: "page", name: work.input.title } as const;
      return changeError(page, error).message;
    }
  }
}

const line = await received;
if (line !== null) {
  const work = ChangeWorkSchema.parse(JSON.parse(line));
  let started = false;
  const ended = await run(work, () => {
    started = true;
    void report({ kind: "started" });
  }).then(
    (answer): ChangeReport => ({ kind: "answer", answer }),
    async (error: unknown): Promise<ChangeReport> =>
      error instanceof NestBusyError
        ? { kind: "busy", running: error.running }
        : { kind: "failed", message: await failure(work, error) },
  );
  if (started) {
    for (const nest of nestsOf(work))
      await refreshNestCatalog(nest, { source: "nido-operation" }).catch(() => null);
  }
  await report(ended);
}
// Stdin stays open until the server closes it.
process.exit(0);
