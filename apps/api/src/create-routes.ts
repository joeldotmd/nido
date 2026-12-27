import { createItem, NEW_PROJECT_TEMPLATES, type NewItem } from "@nido/core";
import type { FastifyInstance } from "fastify";
import type { KeptIdMaps } from "./kept-id-maps.js";
import { NestQueue } from "./nest-queue.js";
import { nestParamsSchema, withRegisteredNest, type NestParams } from "./registered-nest.js";
import { readPageNaming } from "./web-settings.js";
import { MOVE_COUNT_HEADER, PathLog } from "./path-log.js";

/** `folderSeen` is the optional reading for the destination folder. */
type NewItemBody = NewItem & { folderSeen?: string };
import { routeAction } from "./route-actions.js";

const newItemSchema = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "folder"],
  properties: {
    kind: { type: "string", enum: ["page", "folder", "file", "project"] },
    folder: { type: "string", minLength: 1 },
    folderSeen: { type: "string", minLength: 1 },
    name: { type: "string" },
    template: { type: "string", enum: NEW_PROJECT_TEMPLATES },
  },
  // A template only goes with a Project.
  if: { properties: { kind: { not: { const: "project" } } } },
  then: { not: { required: ["template"] } },
} as const;

/**
 * `POST /v1/nests/:nestId/items/create`, a new Page, folder, empty file or Project in a folder, as
 * a list's "New" action makes it. Answers the new item's `path`. A Page's `name` is its title,
 * "Untitled" when none is given, and its folder is named from it, numbered when taken. A Project
 * needs a `name`, and starts from its `template`
 * (`general` when none is given).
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
    { ...routeAction("content.create"), schema: { params: nestParamsSchema, body: newItemSchema } },
    async (request, reply) =>
      withRegisteredNest(options.homePath, request.params.nestId, reply, async (nest) => {
        const naming = await readPageNaming(options.homePath);
        // Wait for moves to finish so a new item can't appear halfway through a folder copy.
        // Capture the count inside the shared task, before a title save can move the new item in
        // this Nest.
        const { created, label } = await (options.moves ?? new NestQueue()).share(
          nest.id,
          async () => {
            const { folderSeen, ...item } = request.body;
            const folder = counts.follow(nest.id, item.folder, folderSeen);
            const made = await createItem(nest.rootPath, { ...item, folder }, { naming });
            // The app can request a new page by ID before the watcher reports its creation. Drop
            // the cached ID map and file list now.
            options.idMaps.forget(nest.id);
            return { created: made, label: counts.label(nest.id) };
          },
        );
        return reply.code(201).header(MOVE_COUNT_HEADER, label).send(created);
      }),
  );
}
