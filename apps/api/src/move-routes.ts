import { relative, resolve, sep } from "node:path";
import {
  createId,
  executeContentTransfer,
  planContentTransfer,
  readTransferProgress,
  resolveContentPath,
  transferIfNameTaken,
  type ApiErrorBody,
  type ContentTransferConflict,
  type ContentTransferIfTaken,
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
import { errorReply } from "./error-reply.js";
import type { KeptIdMaps } from "./kept-id-maps.js";
import {
  isRunning,
  type KeptMovePreview,
  type MovePreviews,
  type MoveRun,
} from "./move-previews.js";
import { NestQueue } from "./nest-queue.js";
import { nestParamsSchema, withRegisteredNest, type NestParams } from "./registered-nest.js";
import { readDuplicateNames } from "./web-settings.js";

type MoveRoutesOptions = {
  homePath: string;
  previews: MovePreviews;
  /** The Nests with a move or a finish running, shared with the transfer routes. */
  movingNests: Set<string>;
  moves?: NestQueue;
  idMaps: Pick<KeptIdMaps, "forget">;
  /** Core's plan. Tests pass one that throws. */
  plan?: typeof planContentTransfer;
  /** Core's run. Tests pass one that stops partway. */
  execute?: typeof executeContentTransfer;
};

/** Refuses a move or a finish while another runs in the same Nest. */
export const ANOTHER_MOVE_RUNNING = "Unable to move: another move is running in this Nest.";

type MoveBody = {
  from: string;
  to: string;
  leaveLinks?: boolean;
  leaveLinksIn?: string[];
  /**
   * When `to`'s name is taken. Without it, the Duplicate names setting decides: under Keep both
   * the item gets a new name, under Replace the item there goes to the trash, and otherwise the
   * preview is blocked by `target-exists`. A rename,
   * `to` in `from`'s folder, is always blocked.
   */
  ifTaken?: ContentTransferIfTaken;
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
    to: nestPath,
    leaveLinks: { type: "boolean" },
    leaveLinksIn: { type: "array", items: nestPath },
    ifTaken: { enum: ["keep-both", "replace"] },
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
    const links = result.links ? moveLinkResultReview(result.links) : null;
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
 */
export async function registerMoveRoutes(
  app: FastifyInstance,
  options: MoveRoutesOptions,
): Promise<void> {
  const {
    homePath,
    previews,
    movingNests,
    moves = new NestQueue(),
    idMaps,
    plan = planContentTransfer,
    execute = executeContentTransfer,
  } = options;

  app.post<{ Params: NestParams; Body: MoveBody }>(
    "/v1/nests/:nestId/moves",
    { schema: { params: nestParamsSchema, body: moveBodySchema } },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) => {
        const { body } = request;
        // Refuses a path that leaves the Nest before anything starts, with `outside-root`.
        const from = resolveContentPath(nest.rootPath, body.from).relativePath;
        const to = resolveContentPath(nest.rootPath, body.to).relativePath;
        const leaveLinksIn = (body.leaveLinksIn ?? []).map(
          (path) => resolveContentPath(nest.rootPath, path).absolutePath,
        );
        const ifTaken = transferIfNameTaken(
          "move",
          from,
          to,
          body.ifTaken,
          await readDuplicateNames(homePath),
        );
        const id = createId();
        const preview = previews.add({ id, nestId: nest.id, from, to });
        // The plan's own ID is the preview's. A move asks for no other, but any would get its own.
        const ids = [id];
        plan("move", nest.rootPath, from, nest.rootPath, to, {
          idFactory: () => ids.shift() ?? createId(),
          leaveLinks: body.leaveLinks === true,
          leaveLinksIn,
          ifTaken,
        }).then(
          (planned) => {
            // Keep both moves it to the first free "name (2)".
            preview.to = planned.targetPath;
            preview.plan = planned;
          },
          (error: unknown) => {
            preview.error = error;
          },
        );
        return reply.code(202).send({ id });
      }),
  );

  app.get<{ Params: MoveParams }>(
    "/v1/nests/:nestId/moves/:id",
    { schema: { params: moveParamsSchema } },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) => {
        const preview = previews.get(nest.id, request.params.id);
        if (!preview) return sendError(reply, 404, "move-not-found");
        return previewAnswer(nest, preview);
      }),
  );

  app.get<{ Params: MoveParams; Querystring: EditsQuery }>(
    "/v1/nests/:nestId/moves/:id/edits",
    { schema: { params: moveParamsSchema, querystring: editsQuerySchema } },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) => {
        const preview = previews.get(nest.id, request.params.id);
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
    "/v1/nests/:nestId/moves/:id/run",
    { schema: { params: moveParamsSchema, body: runBodySchema } },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) => {
        const preview = previews.get(nest.id, request.params.id);
        if (!preview) return sendError(reply, 404, "move-not-found");
        if (preview.run) return sendError(reply, 409, "move-already-run");
        const planned = preview.plan;
        if (planned?.status !== "ready") return sendError(reply, 409, "move-not-ready");
        if (movingNests.has(nest.id)) {
          return sendError(reply, 409, "move-running", ANOTHER_MOVE_RUNNING);
        }
        // Taken before anything awaits, so two runs sent at once can't both start.
        movingNests.add(nest.id);
        const run: MoveRun = {};
        preview.run = run;
        // The dialog marks this Nest as busy before its move starts. Earlier moves and title saves
        // still run first.
        const source = relative(
          resolve(nest.rootPath),
          resolve(planned.sourceRootPath, planned.sourcePath),
        );
        void moves
          .run(
            nest.id,
            () => execute(planned, { confirmed: true, planId: planned.id, authority: "local-api" }),
            [source.split(sep).join("/") || "."],
          )
          .then(
            (result) => {
              run.result = result;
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
