import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  changeCollection,
  ensureItemId,
  FILTER_OPS,
  textRevision,
  updateCollectionBlocks,
  VIEW_LAYOUTS,
  type BlockViewsChange,
  type CollectionBlockUpdate,
  type CollectionChange,
  type CollectionChangeOutcome,
  type CollectionChangeRequest,
  type RegisteredNest,
} from "@nido/core";
import type { FastifyInstance } from "fastify";
import type { KeptIdMaps } from "./kept-id-maps.js";
import {
  exactly,
  fieldChangeSchema,
  startedFrom,
  startOf,
  type StartedFrom,
} from "./page-field-routes.js";
import { NestQueue } from "./nest-queue.js";
import { pageKey, queuedAtPath, type PageQueue } from "./page-queue.js";
import { MOVE_COUNT_HEADER, PathLog } from "./path-log.js";
import { PAGE_SAVE_BODY_LIMIT } from "./page-save-routes.js";
import { routeAction } from "./route-actions.js";
import { nestParamsSchema, withRegisteredNest, type NestParams } from "./registered-nest.js";
import { readWebListSettings } from "./web-settings.js";

/** Limit recursive filter validation to eight levels, counting the outer group as level one. */
export const MAX_FILTER_DEPTH = 8;

type CollectionChangeBody = StartedFrom & {
  change: CollectionChange;
  /** Set to true after the user confirms removal of the choice from affected items. */
  removeFromItems?: boolean;
};

/**
 * After a view rename or removal, `blocks` reports whether the scan succeeded
 * and which pages were updated or skipped. Other saved changes return null
 * for `blocks`.
 */
export type CollectionChangeAnswer =
  | Exclude<CollectionChangeOutcome, { status: "saved" }>
  | (Omit<Extract<CollectionChangeOutcome, { status: "saved" }>, "blocks"> & {
      blocks: CollectionBlockUpdate | null;
    });

const text = { type: "string" };
const texts = { type: "array", items: text };

const condition = {
  type: "object",
  additionalProperties: false,
  required: ["field", "op", "value"],
  properties: {
    field: text,
    op: { enum: [...FILTER_OPS] },
    value: { type: ["string", "number", "boolean"] },
  },
};

/** Allow up to `depth` nested levels, including this group. */
function filterGroup(depth: number): object {
  const parts = depth > 1 ? { oneOf: [condition, filterGroup(depth - 1)] } : condition;
  return {
    type: "object",
    additionalProperties: false,
    required: ["match", "parts"],
    properties: { match: { enum: ["all", "any"] }, parts: { type: "array", items: parts } },
  };
}

/**
 * Omit a setting to leave it unchanged. Use `null` to clear `filter`, `group` or `date`, and `[]`
 * to clear `sort`, `hiddenGroups`, `show` or `dates`. To restore defaults, set `checkbox` to false
 * or `picture` to true.
 */
const settings = {
  layout: { enum: [...VIEW_LAYOUTS] },
  filter: { oneOf: [{ type: "null" }, filterGroup(MAX_FILTER_DEPTH)] },
  sort: {
    type: "array",
    items: {
      type: "object",
      additionalProperties: false,
      required: ["field", "order"],
      properties: { field: text, order: { enum: ["ascending", "descending"] } },
    },
  },
  group: { type: ["string", "null"] },
  hiddenGroups: { type: "array", items: { type: ["string", "null"] } },
  show: texts,
  checkbox: { type: "boolean" },
  date: { type: ["string", "null"] },
  dates: texts,
  picture: { type: "boolean" },
};

const changeSchema = {
  oneOf: [
    {
      type: "object",
      additionalProperties: false,
      required: ["kind", "view"],
      properties: {
        kind: { const: "add-view" },
        view: {
          type: "object",
          additionalProperties: false,
          required: ["name", "layout"],
          properties: { ...settings, name: text },
        },
      },
    },
    {
      type: "object",
      additionalProperties: false,
      required: ["kind", "name", "to"],
      properties: { kind: { const: "rename-view" }, name: text, to: text },
    },
    {
      type: "object",
      additionalProperties: false,
      required: ["kind", "name"],
      properties: { kind: { const: "remove-view" }, name: text },
    },
    {
      type: "object",
      additionalProperties: false,
      required: ["kind", "names"],
      properties: { kind: { const: "order-views" }, names: texts },
    },
    {
      type: "object",
      additionalProperties: false,
      required: ["kind", "name", "settings"],
      properties: {
        kind: { const: "view" },
        name: text,
        settings: { type: "object", additionalProperties: false, properties: settings },
      },
    },
    {
      type: "object",
      additionalProperties: false,
      required: ["kind", "change"],
      properties: { kind: { const: "field" }, change: fieldChangeSchema },
    },
  ],
};

const changeBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["path", "revision", "change"],
  properties: { ...startedFrom, change: changeSchema, removeFromItems: { type: "boolean" } },
};

/** A refused settings change can still leave a newly assigned page ID in the file. */
const ANSWER_STATUS: Record<CollectionChangeOutcome["status"], number> = {
  saved: 200,
  "send-start-text": 409,
  "start-text-mismatch": 409,
  "field-changed": 409,
  "changed-again": 409,
  "read-only": 409,
  "items-read-only": 409,
  "items-have-choice": 409,
  refused: 422,
  "not-permitted": 403,
};

type CollectionSettingsRoutesOptions = {
  homePath: string;
  idMaps: KeptIdMaps;
  /** Page saves, field edits and Collection changes share this queue. */
  pageQueue: PageQueue;
  /** Wait for moves in the Nest before writing the Collection or its items. */
  moves?: NestQueue;
  counts?: PathLog;
};

/**
 * POST /v1/nests/:nestId/items/collection/change edits fields and views.
 * Send the page folder path and revision. On 409 send-start-text, retry
 * with the original page text. A 422 response gives the reason Core refused
 * the settings change. To follow moves, pass the `nido-move-count` value
 * that came with this path in `seen`.
 *
 * Renaming or removing a field updates items visible under the Web app's
 * hidden-file settings. On 409 items-read-only, retry with saveAnyway
 * to include the listed items.
 *
 * Renaming a choice updates visible items that use it. If any visible items
 * use a choice marked for deletion, the route returns 409 items-have-choice
 * with their paths and writes nothing. After confirmation, retry with
 * removeFromItems set to true.
 *
 * Renaming or removing a view updates matching Collection blocks on the
 * Collection page in the same write. The response reports updates to
 * other pages in `blocks`.
 */
export async function registerCollectionSettingsRoutes(
  app: FastifyInstance,
  options: CollectionSettingsRoutesOptions,
): Promise<void> {
  const { homePath, idMaps, pageQueue, moves = new NestQueue(), counts = new PathLog() } = options;

  /**
   * Use the original text sent by the client. Otherwise, read it from disk
   * only if the revision still matches. Return null if the client must supply it.
   */
  async function startOfPage(
    nest: RegisteredNest,
    body: CollectionChangeBody,
  ): Promise<Pick<CollectionChangeRequest, "revision" | "startText" | "startBom"> | null> {
    if (body.startText !== undefined) {
      const { revision, startText, startBom } = body;
      return { revision, startText, startBom: startBom ?? false };
    }
    // Core has read this path as a page folder inside the Nest by now.
    const bytes = await readFile(resolve(nest.rootPath, body.path, "page.md"));
    const startBom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
    const startText = new TextDecoder().decode(bytes.subarray(startBom ? 3 : 0));
    const revision = textRevision(startText, startBom);
    return revision === body.revision ? { revision, startText, startBom } : null;
  }

  /** If Core reports a missing `nido:` block, try assigning a page ID and retry the edit. */
  async function change(
    nest: RegisteredNest,
    body: CollectionChangeBody,
  ): Promise<CollectionChangeOutcome> {
    const { hidden } = await readWebListSettings(homePath, false);
    const run = (start: Pick<CollectionChangeRequest, "revision" | "startText" | "startBom">) =>
      changeCollection(
        nest.rootPath,
        body.path,
        {
          ...start,
          writeAnyway: body.saveAnyway,
          removeFromItems: body.removeFromItems,
          change: body.change,
        },
        {
          hidden,
          // Each item's rewrite waits for that item's other writes, as its value saves do.
          runItemWrite: (path, write) => queuedAtPath(pageQueue, nest, path, write),
        },
      );
    const outcome = await run(startOf(body));
    if (outcome.status !== "refused" || outcome.reason !== "no-nido-block") return outcome;
    const start = await startOfPage(nest, body);
    if (start === null) return { status: "send-start-text" };
    // Add the missing nido block, reusing the recorded ID if there is one.
    // If the page is read-only or in a Git repository, the file stays
    // unchanged and Core refuses the retry.
    const ensured = await ensureItemId(nest.rootPath, body.path, {
      idMap: await idMaps.get(nest),
      moveIntoFile: true,
    });
    // Drop the cached ID map now so the next lookup need not wait for the file watcher.
    if (ensured.created) idMaps.forget(nest.id);
    return run(start);
  }

  /**
   * Queue block updates in the same order as the view changes so consecutive
   * renames reach other pages in order. Wait for the updates only after
   * releasing the Collection queue. Otherwise, a page write waiting for
   * the Collection could block the Collection from updating that page.
   */
  function blocksAfter(
    nest: RegisteredNest,
    body: CollectionChangeBody,
    change: BlockViewsChange | null,
  ): Promise<CollectionBlockUpdate | null> {
    if (change === null) return Promise.resolve(null);
    const collection = pageKey(nest, body.path);
    return pageQueue.queued(`blocks:${collection}`, () =>
      updateCollectionBlocks(nest.rootPath, collection.slice(nest.id.length + 1), change, {
        writeAnyway: body.saveAnyway ?? false,
        runWrite: (path, write) => queuedAtPath(pageQueue, nest, path, write),
      }),
    );
  }

  app.post<{ Params: NestParams; Body: CollectionChangeBody }>(
    "/v1/nests/:nestId/items/collection/change",
    {
      ...routeAction("content.edit"),
      // Allow room for the full original page text when the client retries.
      bodyLimit: PAGE_SAVE_BODY_LIMIT,
      schema: { params: nestParamsSchema, body: changeBodySchema },
      validatorCompiler: exactly,
    },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) => {
        let label = "";
        const answer = await moves.share(nest.id, async (): Promise<CollectionChangeAnswer> => {
          label = counts.label(nest.id);
          // Use the current path for the entire change, including assigning a page ID and updating
          // Collection blocks on other pages.
          const { path, seen } = request.body;
          const body = { ...request.body, path: counts.follow(nest.id, path, seen) };
          const { outcome, blocks } = await queuedAtPath(pageQueue, nest, body.path, async () => {
            const outcome = await change(nest, body);
            return {
              outcome,
              blocks: outcome.status === "saved" ? blocksAfter(nest, body, outcome.blocks) : null,
            };
          });
          return outcome.status === "saved" ? { ...outcome, blocks: await blocks } : outcome;
        });
        return reply
          .code(ANSWER_STATUS[answer.status])
          .header(MOVE_COUNT_HEADER, label)
          .send(answer);
      }),
  );
}
