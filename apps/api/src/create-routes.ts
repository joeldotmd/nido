import {
  createFileAction,
  createFolderAction,
  createPageAction,
  createProjectAction,
  NEW_PROJECT_TEMPLATES,
  runAction,
  type ActionTurn,
  type NewItem,
} from "@nido/core";
import type { FastifyInstance } from "fastify";
import { takeTurn } from "./action-turn.js";
import type { KeptIdMaps } from "./kept-id-maps.js";
import { NestQueue } from "./nest-queue.js";
import { nestParamsSchema, withRegisteredNest, type NestParams } from "./registered-nest.js";
import { readPageNaming } from "./web-settings.js";
import { MOVE_COUNT_HEADER, PathLog } from "./path-log.js";

/** `folderSeen` is the optional reading for the destination folder. */
type NewItemBody = NewItem & { folderSeen?: string };

const newItemSchema = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "folder"],
  properties: {
    kind: { type: "string", enum: ["page", "collection", "folder", "file", "project"] },
    folder: { type: "string", minLength: 1 },
    folderSeen: { type: "string", minLength: 1 },
    name: { type: "string" },
    template: { type: "string", enum: NEW_PROJECT_TEMPLATES },
  },
  // A template only goes with a Project.
  if: { properties: { kind: { not: { const: "project" } } } },
  then: { not: { required: ["template"] } },
} as const;

type CreateContext = Parameters<typeof createPageAction.run>[1] &
  Parameters<typeof createFolderAction.run>[1];

/** When a name is required, Core reports the same error for missing and empty names. */
function createFrom(
  { kind, folder, name, template }: NewItem,
  context: CreateContext,
): Promise<{ path: string }> {
  switch (kind) {
    case "page":
    case "collection":
      return runAction(
        createPageAction,
        { folder, title: name, collection: kind === "collection" },
        context,
      );
    case "project":
      return runAction(createProjectAction, { folder, title: name ?? "", template }, context);
    case "folder":
      return runAction(createFolderAction, { folder, name: name ?? "" }, context);
    case "file":
      return runAction(createFileAction, { folder, name: name ?? "" }, context);
  }
}

/**
 * `POST /v1/nests/:nestId/items/create` creates a page, Collection, folder, empty file, or project
 * and returns its `path`. For pages and Collections, `name` supplies the title and defaults to
 * "Untitled". The folder name comes from the title, with a number added if the name is taken.
 * Projects require a `name` and use the `general` template unless another is specified.
 */
export async function registerCreateRoutes(
  app: FastifyInstance,
  options: {
    homePath: string;
    idMaps: Pick<KeptIdMaps, "forget">;
    moves?: NestQueue;
    counts?: PathLog;
  },
): Promise<void> {
  const counts = options.counts ?? new PathLog();
  app.post<{ Params: NestParams; Body: NewItemBody }>(
    "/v1/nests/:nestId/items/create",
    { schema: { params: nestParamsSchema, body: newItemSchema } },
    async (request, reply) =>
      withRegisteredNest(options.homePath, request.params.nestId, reply, async (nest) => {
        const naming = await readPageNaming(options.homePath);
        // Wait for moves to finish so a new item can't appear halfway through a folder copy.
        // Capture the count inside the shared task, before a title save can move the new item in
        // this Nest.
        let label = "";
        const { path } = await createFrom(request.body, {
          folder: nest.rootPath,
          naming,
          currentPath: (folder) => counts.follow(nest.id, folder, request.body.folderSeen),
          inTurn: <T>(turn: ActionTurn, task: () => Promise<T>) =>
            takeTurn(options.moves ?? new NestQueue(), nest.id, turn, async () => {
              const made = await task();
              // The app can request a new page by ID before the watcher reports its creation. Drop
              // the cached ID map and file list now.
              options.idMaps.forget(nest.id);
              label = counts.label(nest.id);
              return made;
            }),
        });
        return reply.code(201).header(MOVE_COUNT_HEADER, label).send({ path });
      }),
  );
}
