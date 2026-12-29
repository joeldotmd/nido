import { readdirSync } from "node:fs";
import { join, posix } from "node:path";
import { freeRenameName, nameFromTitle, renamePage } from "@nido/core";
import type { PageTitleAnswer, PageTitleBody } from "@nido/core/content-contract";
import type { FastifyInstance } from "fastify";
import type { KeptIdMaps } from "./kept-id-maps.js";
import { unsureUnlessNothing } from "./path-changes.js";
import { hintFor, MOVE_COUNT_HEADER, PathLog, seenProperty } from "./path-log.js";
import { NestQueue } from "./nest-queue.js";
import { nestParamsSchema, withRegisteredNest, type NestParams } from "./registered-nest.js";
import { readPageNaming } from "./web-settings.js";
import { routeAction } from "./route-actions.js";

const pageTitleSchema = {
  type: "object",
  additionalProperties: false,
  required: ["path", "title"],
  properties: {
    path: { type: "string", minLength: 1 },
    ...seenProperty,
    title: { type: "string" },
  },
} as const;

/** If the parent folder can’t be read, return an empty list and let the rename report the error. */
function namesIn(folder: string): string[] {
  try {
    return readdirSync(folder);
  } catch {
    return [];
  }
}

/**
 * `POST /v1/nests/:nestId/items/title` calls `renamePage` and returns the current path, whether the
 * folder moved, and the ID for undoing both changes. Pass Core's error code and message back to the
 * client.
 */
export async function registerPageTitleRoutes(
  app: FastifyInstance,
  options: {
    homePath: string;
    idMaps: Pick<KeptIdMaps, "forget">;
    moves?: NestQueue;
    /** Supplies the move count for title saves. */
    counts?: PathLog;
    /** Core's rename. Tests pass one they can hold. */
    rename?: typeof renamePage;
  },
): Promise<void> {
  const { moves = new NestQueue(), counts = new PathLog(), rename = renamePage } = options;
  app.post<{ Params: NestParams; Body: PageTitleBody }>(
    "/v1/nests/:nestId/items/title",
    { ...routeAction("content.edit"), schema: { params: nestParamsSchema, body: pageTitleSchema } },
    async (request, reply) =>
      withRegisteredNest(options.homePath, request.params.nestId, reply, async (nest) => {
        const naming = await readPageNaming(options.homePath);
        const name = nameFromTitle(request.body.title.trim(), naming);
        const followed = hintFor(counts, nest.id, request.body.path, request.body.seen);
        // An upload into the current folder or the destination can interrupt the rename.
        // If the name is taken, use the same numbered destination as Core so uploads into
        // the existing folder can continue.
        const affected = (): readonly string[] => {
          const [path] = followed();
          if (path === undefined) return [];
          if (name === null) return [path];
          const parent = posix.dirname(path);
          const free = freeRenameName(
            name,
            posix.basename(path),
            namesIn(join(nest.rootPath, parent)),
            naming,
          );
          return free === null ? [path] : [path, posix.join(parent, free)];
        };
        // Keep the paths from the start of the save. Once the rename creates the new folder,
        // checking again would let uploads in.
        let running: readonly string[] | null = null;
        // Queue the title save even when a move is already running in this Nest.
        const { value: result, label } = await moves.run(
          nest.id,
          () => {
            running = affected();
            const path = counts.follow(nest.id, request.body.path, request.body.seen);
            return counts.during(
              nest.id,
              () =>
                rename(nest.rootPath, path, request.body.title, {
                  authority: "local-api",
                  naming,
                }),
              {
                // Even an interrupted rename can move the folder. Clear the Nest's cached ID map so
                // the next lookup checks the current path.
                after: () => options.idMaps.forget(nest.id),
                // Only record a move if saving the title changed the folder path.
                changes: (renamed) =>
                  renamed.moved ? [{ kind: "moved", from: path, to: renamed.path }] : [],
                // Only the `move-failed` rename error can occur after the folder has moved.
                failed: unsureUnlessNothing(path),
              },
            );
          },
          () => running ?? affected(),
        );
        const answer: PageTitleAnswer = {
          path: result.path,
          moved: result.moved,
          changeId: result.changeId,
        };
        return reply.header(MOVE_COUNT_HEADER, label).send(answer);
      }),
  );
}
