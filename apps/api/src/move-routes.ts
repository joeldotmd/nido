import { posix, relative, resolve, sep } from "node:path";
import {
  copyAction,
  copyPreviewAction,
  createId,
  moveAction,
  movePreviewAction,
  readTransferProgress,
  resolveContentPath,
  runAction,
  transferIfNameTaken,
  type ApiErrorBody,
  type ContentTransferConflict,
  type ContentTransferExecutionResult,
  type ContentTransferIfTaken,
  type ContentTransferOperation,
  type ContentTransferPlan,
  type executeContentTransfer,
  type planContentTransfer,
  type RegisteredNest,
} from "@nido/core";
import {
  moveLinkResultReview,
  moveReview,
  type MovePreview,
  type MovePreviewConflict,
  type MovePreviewEdits,
} from "@nido/core/move-review";
import type { FastifyInstance, FastifyReply } from "fastify";
import { otherNestOf, takeTurn } from "./action-turn.js";
import { errorReply } from "./error-reply.js";
import type { KeptIdMaps } from "./kept-id-maps.js";
import {
  isRunning,
  type KeptMovePreview,
  type MovePreviews,
  type MoveRun,
} from "./move-previews.js";
import { NestQueue } from "./nest-queue.js";
import { MovePathsChangedError, unsureUnlessNothing } from "./path-changes.js";
import {
  MOVE_COUNT_HEADER,
  PathLog,
  PathLogError,
  seenProperty,
  type PathChange,
} from "./path-log.js";
import { nestParamsSchema, withRegisteredNest, type NestParams } from "./registered-nest.js";
import { readDuplicateNames } from "./web-settings.js";
import { askedBy } from "./change-sender.js";

type MoveRoutesOptions = {
  homePath: string;
  previews: MovePreviews;
  /** The Nests with a move or a finish running, shared with the transfer routes. */
  movingNests: Set<string>;
  moves?: NestQueue;
  counts?: PathLog;
  idMaps: Pick<KeptIdMaps, "forget">;
  /** Core's plan. Tests pass one that throws. */
  plan?: typeof planContentTransfer;
  /** Core's run. Tests pass one that stops partway. */
  execute?: typeof executeContentTransfer;
};

/** Refuses a move or a finish while another runs in the same Nest. */
export const ANOTHER_MOVE_RUNNING = "Unable to move: another move is running in this Nest.";

/** The API refuses a copy while a move, copy, or recovery is running in the same Nest. */
export const ANOTHER_RUNNING_FOR_COPY =
  "A move, copy, or recovery is already running in this Nest.";

/** Limit retries so repeated path changes can’t delay the move indefinitely. */
const PLAN_TRIES = 3;

/** Convert a plan’s root and path to a path relative to the Nest. */
function inNest(nest: RegisteredNest, root: string, path: string): string {
  return relative(resolve(nest.rootPath), resolve(root, path)).split(sep).join("/") || ".";
}

/**
 * Record any item sent to the trash by Replace, even if the move fails. After a rollback, mark the
 * target as gone because a list may have shown a partial copy there. If recovery is still needed,
 * mark both paths as uncertain.
 *
 * A copy leaves the original in place. If it stops, only the destination is uncertain. On success,
 * log only the item that Replace sent to trash.
 */
function transferChanges(
  operation: ContentTransferOperation,
  source: string,
  target: string,
  result: ContentTransferExecutionResult,
): PathChange[] {
  const replaced: PathChange[] = result.replaced
    ? [{ kind: "gone", paths: [result.replaced.path] }]
    : [];
  if (result.status === "complete") {
    return operation === "copy"
      ? replaced
      : [...replaced, { kind: "moved", from: source, to: target }];
  }
  if (result.status === "blocked") return replaced;
  if (result.recovery === "rolled-back") return [...replaced, { kind: "gone", paths: [target] }];
  return [...replaced, { kind: "unsure", paths: touchedBy(operation, source, target) }];
}

/**
 * Mark both paths as uncertain for a move and only the destination for a copy. This list excludes
 * link edits in other files.
 */
function touchedBy(operation: ContentTransferOperation, source: string, target: string): string[] {
  return operation === "copy" ? [target] : [source, target];
}

/** Keep the move error code but name the operation the caller needs to restart. */
function pathsChanged(operation: ContentTransferOperation): MovePathsChangedError {
  const error = new MovePathsChangedError();
  if (operation === "copy") {
    error.message = "The item or its destination may have changed. Start the copy again.";
  }
  return error;
}

type MoveBody = {
  from: string;
  /** The reading for the source item in `from`. */
  fromSeen?: string;
  to: string;
  /** The reading for the destination folder in `to`. */
  toSeen?: string;
  leaveLinks?: boolean;
  leaveLinksIn?: string[];
  /**
   * When `to`'s name is taken. Without it, the Duplicate names setting decides: under Keep both
   * the item gets a new name, under Replace the item there goes to the trash, and otherwise the
   * preview is blocked by `target-exists`. A rename,
   * `to` in `from`'s folder, is always blocked.
   *
   * Copies in the same folder still honor `ifTaken` and the Duplicate names setting. If the source
   * and destination resolve to the same path, the copy gets a new name even with Replace.
   */
  ifTaken?: ContentTransferIfTaken;
  /**
   * The path in the name conflict. Together with `takenSeen`, it identifies the item the user
   * agreed to replace.
   */
  taken?: string;
  takenSeen?: string;
};

type MoveParams = NestParams & { id: string };

type EditsQuery = { file: string };

const nestPath = { type: "string", minLength: 1 } as const;

const moveBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["from", "to"],
  properties: {
    from: nestPath,
    fromSeen: seenProperty.seen,
    to: nestPath,
    toSeen: seenProperty.seen,
    leaveLinks: { type: "boolean" },
    leaveLinksIn: { type: "array", items: nestPath },
    ifTaken: { enum: ["keep-both", "replace"] },
    taken: nestPath,
    takenSeen: seenProperty.seen,
  },
} as const;

const moveParamsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["nestId", "id"],
  properties: { ...nestParamsSchema.properties, id: { type: "string", minLength: 1 } },
} as const;

const runBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["confirmed"],
  properties: { confirmed: { const: true } },
} as const;

const editsQuerySchema = {
  type: "object",
  additionalProperties: false,
  required: ["file"],
  properties: { file: nestPath },
} as const;

export function sendError(
  reply: FastifyReply,
  status: number,
  code: string,
  message?: string,
): FastifyReply {
  const body: ApiErrorBody = { error: message === undefined ? { code } : { code, message } };
  return reply.code(status).send(body);
}

/** Core's older messages can name a folder by its full path; answers name paths from the Nest's top. */
export function fromNestTop(nest: RegisteredNest, message: string): string {
  const root = resolve(nest.rootPath);
  return message.replaceAll(`${root}${sep}`, "").replaceAll(root, ".");
}

/** What threw, as an answer's error: Core's code, and its message without the Home's path. */
export function thrownAnswer(
  nest: RegisteredNest,
  thrown: unknown,
): { code: string; message?: string } {
  const { error } = errorReply(thrown).body;
  return error.message === undefined
    ? { code: error.code }
    : { code: error.code, message: fromNestTop(nest, error.message) };
}

function conflictsAnswer(
  nest: RegisteredNest,
  conflicts: readonly ContentTransferConflict[],
): MovePreviewConflict[] {
  return conflicts.map(({ code, message, path, protectedName, reason }) => ({
    ...(reason && { reason }),
    code,
    message: fromNestTop(nest, message),
    path,
    ...(protectedName && { protectedName }),
  }));
}

async function previewAnswer(nest: RegisteredNest, preview: KeptMovePreview): Promise<MovePreview> {
  const { id, from, to, plan, run } = preview;
  if (preview.done) return { id, from, to, state: "complete", links: null };
  if (run) {
    if (isRunning(preview)) {
      const progress = await readTransferProgress(nest.rootPath, id);
      return { id, from, to, state: "running", progress };
    }
    if (run.error !== undefined || !run.result) {
      return { id, from, to, state: "failed", error: thrownAnswer(nest, run.error) };
    }
    const { result } = run;
    // The item a Replace moved to trash, while it's still there: enough to restore it.
    const replaced = result.replaced && {
      replaced: {
        id: result.replaced.id,
        name: result.replaced.name,
        kind: result.replaced.kind,
        path: result.replaced.path,
      },
    };
    if (result.status === "blocked") {
      const conflicts = conflictsAnswer(nest, result.conflicts);
      return { id, from, to, state: "blocked", conflicts, ...replaced };
    }
    if (result.status === "interrupted") {
      const message = fromNestTop(nest, result.message);
      return {
        id,
        from,
        to,
        state: "interrupted",
        recovery: result.recovery,
        message,
        ...replaced,
      };
    }
    const links = result.links ? moveLinkResultReview(result.links, result.operation) : null;
    return { id, from, to, state: "complete", links, ...replaced };
  }
  if (preview.error !== undefined) {
    return { id, from, to, state: "failed", error: thrownAnswer(nest, preview.error) };
  }
  if (!plan) return { id, from, to, state: "planning" };
  if (plan.status !== "ready") {
    return { id, from, to, state: "blocked", conflicts: conflictsAnswer(nest, plan.conflicts) };
  }
  const review = moveReview(plan);
  const files = review.files.map(({ edits: _edits, ...file }) => file);
  return { id, from, to, state: "ready", review: { ...review, files } };
}

/**
 * `POST /v1/nests/:nestId/moves`, `GET /v1/nests/:nestId/moves/:id`,
 * `GET /v1/nests/:nestId/moves/:id/edits?file=` and `POST /v1/nests/:nestId/moves/:id/run`. A
 * preview of a big folder can take a minute or two, longer than a request through a proxy lasts,
 * so the `POST` answers with the preview's ID at once and Core plans in the background. The API
 * keeps the plan under that ID, which is also the plan's own ID, so the run names it without
 * sending it back. The run answers at once too and moves in the background, one move per Nest at a
 * time; Core checks every file again before anything moves. Only the run changes files.
 *
 * The four routes under `/v1/nests/:nestId/copies` copy items within a Nest. Each Nest can run only
 * one move or copy at a time.
 */
export async function registerMoveRoutes(
  app: FastifyInstance,
  options: MoveRoutesOptions,
): Promise<void> {
  // Create the defaults here so moves and copies share one queue and one path log.
  const shared = {
    ...options,
    moves: options.moves ?? new NestQueue(),
    counts: options.counts ?? new PathLog(),
  };
  registerOperationRoutes(app, shared, "move");
  registerOperationRoutes(app, shared, "copy");
}

function registerOperationRoutes(
  app: FastifyInstance,
  options: MoveRoutesOptions & Required<Pick<MoveRoutesOptions, "moves" | "counts">>,
  operation: ContentTransferOperation,
): void {
  const copy = operation === "copy";
  const base = `/v1/nests/:nestId/${copy ? "copies" : "moves"}`;
  const { homePath, previews, movingNests, moves, counts, idMaps, plan, execute } = options;
  const keptPreview = (nestId: string, id: string) => {
    const preview = previews.get(nestId, id);
    return preview?.operation === operation ? preview : undefined;
  };

  app.post<{ Params: NestParams; Body: MoveBody }>(
    base,
    { schema: { params: nestParamsSchema, body: moveBodySchema } },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) => {
        const { body } = request;
        // Refuses a path that leaves the Nest before anything starts, with `outside-root`.
        const sentFrom = resolveContentPath(nest.rootPath, body.from).relativePath;
        const sentTo = resolveContentPath(nest.rootPath, body.to).relativePath;
        const asked =
          body.taken === undefined || body.takenSeen === undefined
            ? null
            : {
                path: resolveContentPath(nest.rootPath, body.taken).relativePath,
                seen: body.takenSeen,
              };
        const leaveLinksIn = (body.leaveLinksIn ?? []).map(
          (path) => resolveContentPath(nest.rootPath, path).absolutePath,
        );
        const duplicateNames = await readDuplicateNames(homePath);
        // Treat paths sent with the same parent as a rename. Keep the item in its current folder
        // and reject a name that’s already taken.
        // For a copy requested in the same folder, follow the original only when `fromSeen` and
        // `toSeen` match or both are absent. Otherwise, follow the destination folder from `toSeen`
        // and keep the requested name.
        const sameFolder =
          posix.dirname(sentFrom) === posix.dirname(sentTo) &&
          (!copy || body.fromSeen === body.toSeen);
        const followed = () => {
          const from = counts.follow(nest.id, sentFrom, body.fromSeen);
          // If the item was renamed, number the copy from its current name.
          if (copy && sameFolder && sentFrom === sentTo) return { from, to: from };
          const folder = sameFolder
            ? posix.dirname(from)
            : counts.follow(nest.id, posix.dirname(sentTo), body.toSeen);
          return { from, to: posix.join(folder, posix.basename(sentTo)) };
        };
        // A reading the log can't follow is refused here, before anything starts.
        const first = followed();
        const id = createId();
        const preview = previews.add({ id, operation, nestId: nest.id, ...first });
        void (async () => {
          for (let tries = 1; ; tries += 1) {
            const reading = counts.label(nest.id);
            const { from, to } = followed();
            preview.from = from;
            preview.to = to;
            // Both paths now point to the same place, so there’s nothing to move.
            // A copy still needs a plan so Core can choose the next available name.
            if (!copy && posix.normalize(from) === posix.normalize(to)) {
              preview.done = { label: reading };
              return;
            }
            const ifTaken = transferIfNameTaken(operation, from, to, body.ifTaken, duplicateNames);
            // A Replace choice for the original folder could overwrite a different item at the new
            // location. If the name is taken there, ask the user to check again.
            const followedTarget = posix.normalize(to) !== posix.normalize(sentTo);
            // With `taken`, follow the item even if its folder moved. Without `taken`, check
            // whether the destination path changed.
            const isOther = asked ? !counts.isStillAt(nest.id, asked, to) : followedTarget;
            const noReplace = isOther && ifTaken === "replace";
            // The plan's own ID is the preview's. A move asks for no other, but any would get its
            // own. Core requests a fresh ID for each copied item that already has one.
            const ids = [id];
            const kept: { plan?: ContentTransferPlan } = {};
            const planned = await runAction(
              copy ? copyPreviewAction : movePreviewAction,
              {
                from,
                to,
                leaveLinks: body.leaveLinks,
                leaveLinksIn,
                ifTaken: noReplace ? undefined : ifTaken,
              },
              {
                folder: nest.rootPath,
                idFactory: () => ids.shift() ?? createId(),
                keepPlan: (made) => {
                  kept.plan = made;
                },
                plan,
              },
            );
            // With `taken`, keep the conflict in the preview so the app can ask again. Older
            // clients still get `reading-stale` if the destination moved.
            if (noReplace && !asked && planned.status === "conflict") {
              throw new PathLogError(
                "reading-stale",
                "The destination folder moved. Check the item there before replacing it.",
              );
            }
            // Retry if a path changed during planning. Once we reach the limit, the check before
            // execution still protects both paths.
            if (counts.label(nest.id) !== reading && tries < PLAN_TRIES) continue;
            // Keep both moves it to the first free "name (2)".
            preview.to = planned.to;
            preview.reading = reading;
            preview.plan = kept.plan;
            return;
          }
        })().catch((error: unknown) => {
          preview.error = error;
        });
        return reply.code(202).send({ id });
      }),
  );

  app.get<{ Params: MoveParams }>(
    `${base}/:id`,
    { schema: { params: moveParamsSchema } },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) => {
        const preview = keptPreview(nest.id, request.params.id);
        if (!preview) return sendError(reply, 404, "move-not-found");
        // Use the reading from when the move finished, even if other paths have changed since then.
        // Send the reading from planning so a later Replace refers to the item in this preview.
        const planned = preview.run ? preview.run.label : preview.reading;
        const label = preview.done?.label ?? planned;
        if (label !== undefined) reply.header(MOVE_COUNT_HEADER, label);
        return previewAnswer(nest, preview);
      }),
  );

  app.get<{ Params: MoveParams; Querystring: EditsQuery }>(
    `${base}/:id/edits`,
    {
      schema: { params: moveParamsSchema, querystring: editsQuerySchema },
    },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) => {
        const preview = keptPreview(nest.id, request.params.id);
        if (!preview) return sendError(reply, 404, "move-not-found");
        if (preview.plan?.status !== "ready") return sendError(reply, 409, "move-not-ready");
        const file = moveReview(preview.plan).files.find(
          (candidate) => candidate.path === request.query.file,
        );
        if (!file) return sendError(reply, 404, "file-not-in-move");
        const answer: MovePreviewEdits = { path: file.path, edits: file.edits };
        return answer;
      }),
  );
  app.post<{ Params: MoveParams; Body: { confirmed: true } }>(
    `${base}/:id/run`,
    { schema: { params: moveParamsSchema, body: runBodySchema } },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) => {
        const preview = keptPreview(nest.id, request.params.id);
        if (!preview) return sendError(reply, 404, "move-not-found");
        if (preview.run) return sendError(reply, 409, "move-already-run");
        const planned = preview.plan;
        if (planned?.status !== "ready") return sendError(reply, 409, "move-not-ready");
        if (movingNests.has(nest.id)) {
          const message = copy ? ANOTHER_RUNNING_FOR_COPY : ANOTHER_MOVE_RUNNING;
          return sendError(reply, 409, "move-running", message);
        }
        const asked = askedBy(request);
        // Taken before anything awaits, so two runs sent at once can't both start.
        movingNests.add(nest.id);
        const run: MoveRun = {};
        preview.run = run;
        // The dialog marks this Nest as busy before its move starts. Earlier moves and title saves
        // still run first.
        const source = inNest(nest, planned.sourceRootPath, planned.sourcePath);
        const target = inNest(nest, planned.targetRootPath, planned.targetPath);
        // Check both full paths against the reading from before planning. Core checks the rest of
        // the plan when it runs.
        const unchanged = (path: string) =>
          counts.isStillAt(nest.id, { path, seen: preview.reading });
        let finished: string | undefined;
        void runAction(
          copy ? copyAction : moveAction,
          { previewId: planned.id },
          {
            folder: nest.rootPath,
            nestRoot: nest.rootPath,
            keptPlan: (id) => (id === planned.id ? planned : undefined),
            confirmed: true,
            ...asked,
            execute,
            // The destination can appear in listings before the transfer finishes.
            // An upload there could interrupt the transfer, so protect both paths until it ends.
            inTurn: async (turn, task) => {
              const run = async () => {
                if (!unchanged(source) || !unchanged(target)) throw pathsChanged(operation);
                return counts.during(nest.id, task, {
                  after: () => idMaps.forget(nest.id),
                  changes: (result) => transferChanges(operation, source, target, result),
                  failed: unsureUnlessNothing(...touchedBy(operation, source, target)),
                });
              };
              const other = await otherNestOf(homePath, nest, turn);
              const { value, label } = await takeTurn(moves, nest.id, turn, run, other);
              finished = label;
              return value;
            },
          },
        )
          .then(
            (result) => {
              run.result = result;
              run.label = finished;
            },
            (error: unknown) => {
              run.error = error;
            },
          )
          .finally(() => {
            // Items may have moved, even in a move that stopped: drop what's kept about them.
            idMaps.forget(nest.id);
            movingNests.delete(nest.id);
            previews.renew(preview);
          });
        return reply.code(202).send({ id: preview.id });
      }),
  );
}
