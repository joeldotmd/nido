import { createItem, NEW_PROJECT_TEMPLATES, type NewItem } from "@nido/core";
import type { FastifyInstance } from "fastify";
import { nestParamsSchema, withRegisteredNest, type NestParams } from "./registered-nest.js";
import { readPageNaming } from "./web-settings.js";

const newItemSchema = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "folder"],
  properties: {
    kind: { type: "string", enum: ["page", "folder", "file", "project"] },
    folder: { type: "string", minLength: 1 },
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
  options: { homePath: string },
): Promise<void> {
  app.post<{ Params: NestParams; Body: NewItem }>(
    "/v1/nests/:nestId/items/create",
    { schema: { params: nestParamsSchema, body: newItemSchema } },
    async (request, reply) =>
      withRegisteredNest(options.homePath, request.params.nestId, reply, async (nest) => {
        const created = await createItem(nest.rootPath, request.body, {
          naming: await readPageNaming(options.homePath),
        });
        return reply.code(201).send(created);
      }),
  );
}
