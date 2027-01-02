import { posix } from "node:path";
import multipart, { type Multipart } from "@fastify/multipart";
import {
  parseUploadPlan,
  runAction,
  uploadAction,
  uploadCheckAction,
  UploadError,
  UploadIncompleteError,
  type UploadClash,
  type UploadFile,
  type UploadItem,
} from "@nido/core";
import type { FastifyInstance } from "fastify";
import { takeTurn } from "./action-turn.js";
import { NestQueue } from "./nest-queue.js";
import { changedNothing } from "./path-changes.js";
import {
  MOVE_COUNT_HEADER,
  PathLog,
  PathLogError,
  seenProperty,
  sendFollowed,
  withTakenReading,
  type PathChange,
} from "./path-log.js";
import { nestParamsSchema, withRegisteredNest, type NestParams } from "./registered-nest.js";
import { readDuplicateNames } from "./web-settings.js";
import { askedBy } from "./change-sender.js";

type UploadRoutesOptions = { homePath: string; moves?: NestQueue; counts?: PathLog };

type ClashesBody = { folder: string; folderSeen?: string; items: UploadItem[] };

const clashesBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["folder", "items"],
  properties: {
    folder: { type: "string", minLength: 1 },
    folderSeen: seenProperty.seen,
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "kind"],
        properties: {
          name: { type: "string", minLength: 1 },
          kind: { type: "string", enum: ["file", "folder"] },
        },
      },
    },
  },
} as const;

function unreadableParts(): UploadError {
  return new UploadError(
    "invalid-upload",
    "Unable to read the upload: send `plan` first, then a `path` before each `file`.",
  );
}

/** A body the multipart reader can't read, such as one cut off before its end, is the client's. */
function unreadableBody(error: unknown): UploadError {
  const reason = error instanceof Error ? error.message : String(error);
  return new UploadError("invalid-upload", `Unable to read the upload: ${reason}`);
}

/** A part's bytes, with the reader's errors as the client's. */
async function* partBytes(file: AsyncIterable<Uint8Array>): AsyncGenerator<Uint8Array> {
  try {
    for await (const chunk of file) yield chunk;
  } catch (error) {
    throw unreadableBody(error);
  }
}

/**
 * The uploaded files of a multipart body, after its `plan`: each `file` part follows a `path` field
 * that says where it goes, relative to the plan's folder. The part's own file name isn't used,
 * because browsers keep only the last name of a path.
 */
async function* uploadedFiles(parts: AsyncIterator<Multipart>): AsyncGenerator<UploadFile> {
  let path: string | null = null;
  const nextPart = () =>
    parts.next().catch((error: unknown) => Promise.reject(unreadableBody(error)));
  for (let next = await nextPart(); !next.done; next = await nextPart()) {
    const part = next.value;
    if (part.type === "field") {
      if (part.fieldname !== "path" || path !== null || typeof part.value !== "string") {
        throw unreadableParts();
      }
      path = part.value;
      continue;
    }
    if (part.fieldname !== "file" || path === null) throw unreadableParts();
    yield { path, content: partBytes(part.file) };
    path = null;
  }
  if (path !== null) throw unreadableParts();
}

/**
 * `POST /v1/nests/:nestId/uploads/clashes`, which uploaded names are taken in a folder, so the
 * Web app can ask Replace, Keep both or Cancel for each before sending any bytes; and
 * `POST /v1/nests/:nestId/uploads`, a `multipart/form-data` upload: a `plan` field (JSON: the
 * `folder`, a `choices` answer per taken name, and empty `folders` to make), then a `path` field
 * before each `file`. A taken name with no choice follows the Duplicate names setting: kept beside
 * the other under Keep both, the other sent to the trash under Replace, else the upload fails with 409 `upload-clash` and its clashes.
 * Both the clash check and a rejected upload return a reading. For Replace or Merge, the client
 * sends it back in `takenSeen` for each name so a different item triggers `upload-clash` again.
 */
export async function registerUploadRoutes(
  app: FastifyInstance,
  options: UploadRoutesOptions,
): Promise<void> {
  const { homePath, moves = new NestQueue(), counts = new PathLog() } = options;

  app.post<{ Params: NestParams; Body: ClashesBody }>(
    "/v1/nests/:nestId/uploads/clashes",
    {
      schema: { params: nestParamsSchema, body: clashesBodySchema },
    },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, (nest) => {
        const { folder, folderSeen, items } = request.body;
        return sendFollowed(
          reply,
          counts,
          nest.id,
          { path: folder, seen: folderSeen },
          (path): Promise<{ clashes: UploadClash[] }> =>
            runAction(
              uploadCheckAction,
              { folder: path, items },
              { folder: nest.rootPath, nestRoot: nest.rootPath },
            ),
        );
      }),
  );

  // Multipart bodies are read only here. Files have no size limit: the API is the owner's own.
  await app.register(async (scope) => {
    await scope.register(multipart, {
      limits: { fileSize: Infinity, files: Infinity, parts: Infinity, fieldSize: 1_048_576 },
    });
    scope.post<{ Params: NestParams }>(
      "/v1/nests/:nestId/uploads",
      { schema: { params: nestParamsSchema } },
      async (request, reply) =>
        withRegisteredNest(homePath, request.params.nestId, reply, async (nest) => {
          const parts = request.parts()[Symbol.asyncIterator]();
          const first = await parts.next().catch((error: unknown) => {
            throw unreadableBody(error);
          });
          if (first.done || first.value.type !== "field" || first.value.fieldname !== "plan") {
            throw unreadableParts();
          }
          let plan: unknown;
          try {
            plan = JSON.parse(String(first.value.value));
          } catch {
            throw new UploadError("invalid-upload", "Unable to read the upload's plan.");
          }
          const { folderSeen, takenSeen, rest } = withoutReadings(plan);
          const parsed = parseUploadPlan(rest);
          const duplicateNames = await readDuplicateNames(homePath);
          const followed = () => counts.follow(nest.id, parsed.folder, folderSeen);
          let folder = parsed.folder;
          let moved = false;
          let label = "";
          // Collect the paths of items that Replace or Merge sent to the trash so we can mark
          // them all as gone.
          const replaced: string[] = [];
          const gone = (): PathChange[] =>
            replaced.length > 0 ? [{ kind: "gone", paths: [...replaced] }] : [];
          const start = () => {
            folder = followed();
            // If the folder moved, reject Replace and Merge choices made for its old location.
            // Switch Replace to Ask when the folder moves. Keep both is still safe because it
            // preserves the existing item.
            moved = posix.normalize(folder) !== posix.normalize(parsed.folder);
            const replaces = Object.values(parsed.choices).some(
              (choice) => choice === "replace" || choice === "merge",
            );
            if (moved && replaces)
              throw new PathLogError(
                "reading-stale",
                "The destination folder moved. Choose it again before replacing files or merging folders.",
              );
            label = counts.label(nest.id);
          };
          const result = await runAction(uploadAction, parsed, {
            ...askedBy(request),
            folder: nest.rootPath,
            nestRoot: nest.rootPath,
            files: uploadedFiles(parts),
            duplicateNames: () => (moved && duplicateNames === "replace" ? "ask" : duplicateNames),
            replaced: (path) => replaced.push(path),
            currentPath: followed,
            stillAsked: (path) =>
              counts.isStillAt(nest.id, { path, seen: takenSeen.get(posix.basename(path)) }),
            inTurn: (turn, task) =>
              takeTurn(moves, nest.id, turn, async () => {
                if (turn.kind !== "alone") {
                  start();
                  return task();
                }
                const place = () =>
                  counts.during(nest.id, task, {
                    after: () => {},
                    changes: gone,
                    failed: (error) => [
                      ...gone(),
                      ...uploadUnsure(error, folder, turn.paths() ?? []),
                    ],
                  });
                const placed = await withTakenReading(reply, counts, nest.id, isClash, place);
                label = placed.label;
                return placed.value;
              }),
          });
          return reply.header(MOVE_COUNT_HEADER, label).send(result);
        }),
    );
  });
}

const isClash = (error: unknown) => error instanceof UploadError && error.code === "upload-clash";

const isReading = (value: unknown): value is string => typeof value === "string" && value !== "";

type PlanReadings = { folderSeen?: string; takenSeen: Map<string, string>; rest: unknown };

/**
 * Remove `folderSeen` and `takenSeen` before Core validates the plan. Only the API uses the
 * readings.
 */
function withoutReadings(plan: unknown): PlanReadings {
  if (typeof plan !== "object" || plan === null) return { takenSeen: new Map(), rest: plan };
  const { folderSeen, takenSeen = {}, ...rest } = plan as Record<string, unknown>;
  if (
    typeof takenSeen !== "object" ||
    takenSeen === null ||
    !Object.values(takenSeen).every(isReading)
  ) {
    throw new UploadError("invalid-upload", "Unable to read the upload's plan.");
  }
  if (folderSeen !== undefined && !isReading(folderSeen)) {
    throw new UploadError(
      "invalid-upload",
      "The upload’s folder details are invalid. Choose the folder again.",
    );
  }
  return { folderSeen, takenSeen: new Map(Object.entries(takenSeen)), rest };
}

/**
 * Mark only the failed paths as uncertain after a partial upload. Record nothing for an early
 * refusal. For other failures, mark every intended destination as uncertain.
 */
function uploadUnsure(error: unknown, folder: string, places: readonly string[]): PathChange[] {
  if (error instanceof UploadIncompleteError) {
    const paths = error.failed.map((item) => item.path ?? posix.join(folder, item.name));
    return paths.length > 0 ? [{ kind: "unsure", paths }] : [];
  }
  return changedNothing(error) ? [] : [{ kind: "unsure", paths: places }];
}
