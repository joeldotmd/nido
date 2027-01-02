import {
  EarlierUndoInterrupted,
  journalRelativePath,
  readUndoEnd,
  readUndoPlaces,
  UndoError,
  type ActionTurn,
  type RegisteredNest,
  type UndoAction,
  type UndoAnswer,
  type UndoChangeOptions,
  type UndoPlaces,
  type UndoResult,
  type UndoStep,
  type UnfinishedUndoState,
} from "@nido/core";
import { otherNestOf, takeTurn, type OtherNest } from "./action-turn.js";
import type { KeptIdMaps } from "./kept-id-maps.js";
import type { KeptUndo, KeptUndos } from "./kept-undos.js";
import { fromNestTop, thrownAnswer } from "./move-routes.js";
import type { NestQueue } from "./nest-queue.js";
import type { PathChange, PathLog } from "./path-log.js";

/** Steps default to the current Nest unless the move crossed Nest boundaries. */
export function nestsOf(step: UndoStep | UndoAction, ownId: string): string[] {
  if (step.action === "retitle" || step.action === "move-blocks") return [ownId];
  if (step.action !== "move") return [step.nestId ?? ownId];
  return [...new Set([step.fromNestId ?? ownId, step.toNestId ?? ownId])];
}

/**
 * Record moves as `moved` and moves to trash as `gone`. Restoring an item or reverting a title
 * leaves existing paths valid. For a move between Nests, mark the source path as `gone`.
 * Existing paths in the target Nest stay valid.
 */
function stepChanges(step: UndoStep, nestId: string): PathChange[] {
  if (step.action === "move") {
    if (step.fromNestId === step.toNestId) return [{ kind: "moved", from: step.from, to: step.to }];
    return step.fromNestId === nestId ? [{ kind: "gone", paths: [step.from] }] : [];
  }
  return step.action === "trash" ? [{ kind: "gone", paths: [step.path] }] : [];
}

/**
 * A listing may have shown a partial copy at the destination. After rollback, mark only that path
 * as gone. If the move stopped partway, either path may have changed. A refusal before the move
 * starts leaves both paths valid. For moves between Nests, log only the path in the current Nest.
 */
function failedStepChanges(action: UndoAction, nestId: string, error: unknown): PathChange[] {
  if (action.action !== "move") return [];
  const ended = error instanceof UndoError ? error.moveEnded : "stopped";
  const { from, to } = pathsIn(action, nestId);
  if (ended === "rolled-back") return to.length > 0 ? [{ kind: "gone", paths: to }] : [];
  return ended === "stopped" ? [{ kind: "unsure", paths: [...from, ...to] }] : [];
}

/** For a move between Nests, each Nest gets only its own path. */
function pathsIn(move: UndoMove, nestId: string): { from: string[]; to: string[] } {
  const isBetween = move.fromNestId !== move.toNestId;
  return {
    from: !isBetween || move.fromNestId === nestId ? [move.from] : [],
    to: !isBetween || move.toNestId === nestId ? [move.to] : [],
  };
}

type UndoMove = NonNullable<UnfinishedUndoState["pendingMove"]>;

/** Omit `places` if the lookup fails. A successful lookup can still return `item: null`. */
export async function placesOf(
  nest: RegisteredNest,
  id: string,
  changeId: string,
): Promise<{ places?: UndoPlaces }> {
  const places = await readUndoPlaces(nest.rootPath, id, changeId).catch(() => null);
  return places ? { places } : {};
}

export function failedAnswer(
  nest: RegisteredNest,
  other: RegisteredNest | null,
  id: string,
  error: unknown,
  places: { places?: UndoPlaces },
): UndoAnswer {
  const failed = thrownAnswer(nest, error);
  if (other && failed.message !== undefined) failed.message = fromNestTop(other, failed.message);
  if (!(error instanceof UndoError)) return { id, state: "failed", error: failed };
  return {
    id,
    state: "failed",
    error: {
      ...failed,
      ...(error.reason && { cause: error.reason }),
      ...(error instanceof EarlierUndoInterrupted &&
        error.isDamaged && { damagedFile: journalRelativePath(error.undoId) }),
    },
    ...places,
    ...(error.partial && { steps: error.partial.steps }),
  };
}

/**
 * Report a saved result as complete and a journal without a result as incomplete. Keep the steps
 * that finished.
 */
export async function endAnswer(
  nest: RegisteredNest,
  id: string,
  end: NonNullable<Awaited<ReturnType<typeof readUndoEnd>>>,
): Promise<UndoAnswer> {
  if ("complete" in end) return { state: "complete", ...end.complete };
  // Without the journal, nobody can say which steps ran or where the item is.
  if (!end.stopped) return { id, state: "failed", error: { code: "incomplete" } };
  const { undid, steps } = end.stopped;
  const places = await placesOf(nest, id, undid);
  return { id, state: "failed", error: { code: "incomplete" }, ...places, steps };
}

type UndoRunnerOptions = {
  homePath: string;
  idMaps: Pick<KeptIdMaps, "forget">;
  moves: NestQueue;
  counts: PathLog;
  undos: KeptUndos;
};

type UndoRun = {
  nest: RegisteredNest;
  /** Already marked as running. */
  kept: KeptUndo;
  changeId: string;
  /** A move that recovery finishes or rolls back before the undo's remaining steps. */
  pendingMove?: UndoMove | null;
};

type UndoRunContext = Required<Pick<UndoChangeOptions, "aroundStep" | "onMove">> & {
  folder: string;
  nestRoot: string;
  homePath: string;
  inTurn: <Result>(turn: ActionTurn, task: () => Promise<Result>) => Promise<Result>;
};

export type RunUndo = (
  run: UndoRun,
  action: (context: UndoRunContext) => Promise<UndoResult | null>,
) => Promise<void>;

/**
 * The runner starts or resumes an undo in the background and saves the result.
 * It resolves once the undo is queued. Await it before replying so later requests can't jump ahead.
 */
export function createUndoRunner({
  homePath,
  idMaps,
  moves,
  counts,
  undos,
}: UndoRunnerOptions): RunUndo {
  return async ({ nest, kept, changeId, pendingMove = null }, action) => {
    const { id } = kept;
    const logged = <Value>(
      action: UndoAction,
      run: () => Promise<Value>,
      changes: (value: Value, nestId: string) => PathChange[],
      failed: (error: unknown, nestId: string) => PathChange[],
    ): Promise<Value> =>
      nestsOf(action, nest.id).reduce(
        (task, nestId) => async () => {
          const { value } = await counts.during(nestId, task, {
            after: () => idMaps.forget(nestId),
            changes: (value) => changes(value, nestId),
            failed: (error) => failed(error, nestId),
          });
          return value;
        },
        run,
      )();
    let other: OtherNest | null = null;
    let label: string | undefined;
    let places: { places?: UndoPlaces } = {};
    let isQueued = () => {};
    const queued = new Promise<void>((resolve) => (isQueued = resolve));
    void action({
      folder: nest.rootPath,
      nestRoot: nest.rootPath,
      homePath,
      onMove: (moveId) => {
        kept.moveId = moveId;
      },
      // Log each step separately. A list read during a restore must distinguish the
      // restored item from the one that just moved away.
      aroundStep: async (step, run) => {
        const done = await logged(step, run, stepChanges, (error, nestId) =>
          failedStepChanges(step, nestId, error),
        );
        kept.moveId = null;
        return done;
      },
      // A folder can reappear before the undo finishes. Hold uploads to that folder
      // until then so a new file can't interrupt the undo.
      inTurn: async (turn, task) => {
        other = await otherNestOf(homePath, nest, turn);
        // Recovery finishes or rolls back the pending move outside `aroundStep`.
        // Log both paths as `unsure`, each in its own Nest, even if recovery fails.
        const run = () => {
          if (!pendingMove) return task();
          const unsure = (_ended: unknown, nestId: string): PathChange[] => {
            const { from, to } = pathsIn(pendingMove, nestId);
            return [{ kind: "unsure", paths: [...from, ...to] }];
          };
          return logged(pendingMove, task, unsure, unsure);
        };
        const running = takeTurn(
          moves,
          nest.id,
          turn,
          async () => {
            const result = await run().catch(async (error: unknown) => {
              // Read the item's location before the next queued change can move it.
              if (error instanceof UndoError && error.code === "incomplete") {
                places = await placesOf(nest, id, changeId);
              }
              throw error;
            });
            // Read the move count before the next queued change can increase it.
            label = counts.label(nest.id);
            return result;
          },
          other,
        );
        isQueued();
        return running;
      },
    })
      .then(async (result) => {
        if (result) return undos.end(kept, { state: "complete", ...result }, label);
        // Another program may have finished the undo first.
        const end = await readUndoEnd(nest.rootPath, id);
        const gone: UndoAnswer = { id, state: "failed", error: { code: "undo-not-found" } };
        undos.end(kept, end ? await endAnswer(nest, id, end) : gone);
      })
      .catch((error: unknown) =>
        undos.end(kept, failedAnswer(nest, other?.nest ?? null, id, error, places)),
      )
      .finally(isQueued);
    await queued;
  };
}
