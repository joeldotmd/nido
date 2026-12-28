import {
  changePageField,
  FIELD_TYPES,
  readPageFieldsAt,
  savePageField,
  STATUS_GROUPS,
  type PageFieldChange,
  type PageFieldChangeOutcome,
  type PageFieldSaveOutcome,
  type RegisteredNest,
} from "@nido/core";
import type { FrontmatterValue } from "@nido/core";
import { Ajv } from "ajv";
import type { FastifyInstance, FastifySchemaCompiler } from "fastify";
import { NestQueue } from "./nest-queue.js";
import { pageFieldsAnswer } from "./page-field-answer.js";
import { PAGE_SAVE_BODY_LIMIT } from "./page-save-routes.js";
import { itemFolderKey, queuedAtPath, type PageQueue } from "./page-queue.js";
import { PathLog, seenProperty, sendFollowed, type SeenQuery } from "./path-log.js";
import {
  nestParamsSchema,
  pathSchema,
  withRegisteredNest,
  type NestParams,
  type PathQuery,
} from "./registered-nest.js";
import { routeAction } from "./route-actions.js";

/**
 * Preserve the types sent by the client so "false" stays a string.
 * Reject unknown keys. Removing them while checking one kind of change
 * could alter the request before we check the next kind.
 */
const exactValidator = new Ajv({ coerceTypes: false, allowUnionTypes: true });
export const exactly: FastifySchemaCompiler<object> = ({ schema }) =>
  exactValidator.compile(schema);

/** What a change to a page's fields is made against: the revision it was read at. */
export type StartedFrom = {
  path: string;
  /** The `nido-move-count` value returned with this path. Use it to follow later moves. */
  seen?: string;
  revision: string;
  /** The file's text at that revision, sent once the answer asks for it. */
  startText?: string;
  startBom?: boolean;
  /** Save a read-only file too. It stays read-only. */
  saveAnyway?: boolean;
};

type FieldValueBody = StartedFrom & { name: string; value: FrontmatterValue | null };

type FieldChangeBody = StartedFrom & { change: PageFieldChange };

export const startedFrom = {
  path: { type: "string", minLength: 1 },
  ...seenProperty,
  revision: { type: "string", minLength: 1 },
  startText: { type: "string" },
  startBom: { type: "boolean" },
  saveAnyway: { type: "boolean" },
};

const fieldsQuerySchema = {
  ...pathSchema,
  properties: { ...pathSchema.properties, ...seenProperty },
};

const valueBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["path", "revision", "name", "value"],
  properties: {
    ...startedFrom,
    name: { type: "string" },
    value: {
      oneOf: [
        { type: ["string", "number", "boolean", "null"] },
        {
          type: "object",
          additionalProperties: false,
          required: ["date"],
          properties: { date: { type: "string" } },
        },
        { type: "array", items: { type: "string" } },
      ],
    },
  },
};

const choices = {
  type: "array",
  items: {
    type: "object",
    additionalProperties: false,
    required: ["name"],
    properties: {
      name: { type: "string" },
      group: { enum: [...STATUS_GROUPS, null] },
      color: { type: ["string", "null"] },
    },
  },
};
const fieldType = { enum: [...FIELD_TYPES] };
const show = { enum: ["always", "never", null] };

/** Each change by its `kind`, as `PageFieldChange` has them. */
export const fieldChangeSchema = {
  oneOf: [
    {
      type: "object",
      additionalProperties: false,
      required: ["kind", "name", "type"],
      properties: {
        kind: { const: "add" },
        name: { type: "string" },
        type: fieldType,
        choices,
        show,
      },
    },
    {
      type: "object",
      additionalProperties: false,
      required: ["kind", "name", "to"],
      properties: { kind: { const: "rename" }, name: { type: "string" }, to: { type: "string" } },
    },
    {
      type: "object",
      additionalProperties: false,
      required: ["kind", "name"],
      properties: { kind: { const: "remove" }, name: { type: "string" } },
    },
    {
      type: "object",
      additionalProperties: false,
      required: ["kind", "name", "type"],
      properties: { kind: { const: "type" }, name: { type: "string" }, type: fieldType },
    },
    {
      type: "object",
      additionalProperties: false,
      required: ["kind", "name", "choices"],
      properties: { kind: { const: "choices" }, name: { type: "string" }, choices },
    },
    {
      type: "object",
      additionalProperties: false,
      required: ["kind", "name", "choice", "to"],
      properties: {
        kind: { const: "rename-choice" },
        name: { type: "string" },
        choice: { type: "string" },
        to: { type: "string" },
      },
    },
    {
      type: "object",
      additionalProperties: false,
      required: ["kind", "name", "choice"],
      properties: {
        kind: { const: "remove-choice" },
        name: { type: "string" },
        choice: { type: "string" },
      },
    },
    {
      type: "object",
      additionalProperties: false,
      required: ["kind", "name", "show"],
      properties: { kind: { const: "show" }, name: { type: "string" }, show },
    },
  ],
};

const changeBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["path", "revision", "change"],
  properties: { ...startedFrom, change: fieldChangeSchema },
};

/** A value save can add a Collection choice even if the item write later fails. */
const ANSWER_STATUS: Record<
  PageFieldSaveOutcome["status"] | PageFieldChangeOutcome["status"],
  number
> = {
  saved: 200,
  "send-start-text": 409,
  "start-text-mismatch": 409,
  "field-changed": 409,
  "changed-again": 409,
  "read-only": 409,
  refused: 422,
  "not-permitted": 403,
};

/** The request Core takes: the start text only once it's sent. */
export function startOf(body: StartedFrom) {
  const request = { revision: body.revision, writeAnyway: body.saveAnyway };
  return body.startText === undefined
    ? request
    : { ...request, startText: body.startText, startBom: body.startBom ?? false };
}

type PageFieldRoutesOptions = {
  homePath: string;
  /** The writes to each page, shared with the page save, so one waits for the other. */
  pageQueue: PageQueue;
  /** The Nest's moves, which a write waits for so its page can't move meanwhile. */
  moves?: NestQueue;
  /** The Nest's move history maps an earlier path to the current one. */
  counts?: PathLog;
};

/**
 * GET /v1/nests/:nestId/items/fields?path= returns the file revision,
 * fields with or without definitions, and any issues. Check `cut` to see
 * whether the API replaced or omitted anything.
 *
 * POST to fields/value to set or clear a value. POST to fields/change to
 * edit a field defined on the page. Both require the revision from the read.
 * On 409 send-start-text, retry with the original file text in startText.
 * On 422 refused, the response includes Core's reason.
 *
 * Field edits and document saves for the same page run one at a time.
 * Both wait for moves in the Nest.
 *
 * Send the `nido-move-count` value that came with the path in `seen`. If the
 * API can't follow the path, it returns 409 without writing anything. The code
 * is `item-gone` for a page moved to the trash and `reading-stale` for an
 * unusable reading.
 */
export async function registerPageFieldRoutes(
  app: FastifyInstance,
  options: PageFieldRoutesOptions,
): Promise<void> {
  const { homePath, pageQueue, moves = new NestQueue(), counts = new PathLog() } = options;

  const queuedAt = <Result>(nest: RegisteredNest, path: string, work: () => Promise<Result>) =>
    queuedAtPath(pageQueue, nest, path, work);

  app.get<{ Params: NestParams; Querystring: PathQuery & SeenQuery }>(
    "/v1/nests/:nestId/items/fields",
    {
      ...routeAction("content.read"),
      schema: { params: nestParamsSchema, querystring: fieldsQuerySchema },
    },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, (nest) =>
        sendFollowed(reply, counts, nest.id, request.query, async (path) =>
          pageFieldsAnswer(await readPageFieldsAt(nest.rootPath, path)),
        ),
      ),
  );

  app.post<{ Params: NestParams; Body: FieldValueBody }>(
    "/v1/nests/:nestId/items/fields/value",
    {
      ...routeAction("content.edit"),
      // A page that changed since it was read comes with its whole text, as a page save does.
      bodyLimit: PAGE_SAVE_BODY_LIMIT,
      schema: { params: nestParamsSchema, body: valueBodySchema },
      validatorCompiler: exactly,
    },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) => {
        const { body } = request;
        const outcome = await moves.share(nest.id, async () => {
          // Resolve the path here because Nido can't move the page again until the save finishes.
          const path = counts.follow(nest.id, body.path, body.seen);
          const save = () =>
            queuedAt(nest, path, () =>
              savePageField(nest.rootPath, path, {
                ...startOf(body),
                name: body.name,
                value: body.value,
              }),
            );
          // A new choice also changes the Collection page. Queue the Collection first,
          // then the item, so both kinds of edit take the queues in the same order.
          const folder = itemFolderKey(nest, path);
          return folder === null ? save() : pageQueue.queued(folder, save);
        });
        return reply.code(ANSWER_STATUS[outcome.status]).send(outcome);
      }),
  );

  app.post<{ Params: NestParams; Body: FieldChangeBody }>(
    "/v1/nests/:nestId/items/fields/change",
    {
      ...routeAction("content.edit"),
      bodyLimit: PAGE_SAVE_BODY_LIMIT,
      schema: { params: nestParamsSchema, body: changeBodySchema },
      validatorCompiler: exactly,
    },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) => {
        const { body } = request;
        const outcome = await moves.share(nest.id, async () => {
          const path = counts.follow(nest.id, body.path, body.seen);
          return queuedAt(nest, path, () =>
            changePageField(nest.rootPath, path, { ...startOf(body), change: body.change }),
          );
        });
        return reply.code(ANSWER_STATUS[outcome.status]).send(outcome);
      }),
  );
}
