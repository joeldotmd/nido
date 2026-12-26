import multipart, { type Multipart } from "@fastify/multipart";
import {
  findUploadClashes,
  parseUploadPlan,
  receiveUpload,
  UploadError,
  type UploadClash,
  type UploadFile,
  type UploadItem,
} from "@nido/core";
import type { FastifyInstance } from "fastify";
import { NestQueue } from "./nest-queue.js";
import { nestParamsSchema, withRegisteredNest, type NestParams } from "./registered-nest.js";
import { readDuplicateNames } from "./web-settings.js";

type UploadRoutesOptions = { homePath: string; moves?: NestQueue };

type ClashesBody = { folder: string; items: UploadItem[] };

const clashesBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["folder", "items"],
  properties: {
    folder: { type: "string", minLength: 1 },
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
 */
export async function registerUploadRoutes(
  app: FastifyInstance,
  options: UploadRoutesOptions,
): Promise<void> {
  const { homePath, moves = new NestQueue() } = options;

  app.post<{ Params: NestParams; Body: ClashesBody }>(
    "/v1/nests/:nestId/uploads/clashes",
    { schema: { params: nestParamsSchema, body: clashesBodySchema } },
    async (request, reply) =>
      withRegisteredNest(
        homePath,
        request.params.nestId,
        reply,
        async (nest): Promise<{ clashes: UploadClash[] }> => ({
          clashes: await findUploadClashes(nest.rootPath, request.body.folder, request.body.items),
        }),
      ),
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
          const parsed = parseUploadPlan(plan);
          const duplicateNames = await readDuplicateNames(homePath);
          // While files arrive, block moves of the destination folder and its ancestors. Queue
          // final placement as a separate move.
          return moves.stage(nest.id, parsed.folder, () =>
            receiveUpload(nest.rootPath, parsed, uploadedFiles(parts), {
              authority: "local-api",
              duplicateNames,
              place: (places, step) => moves.run(nest.id, step, places),
            }),
          );
        }),
    );
  });
}
