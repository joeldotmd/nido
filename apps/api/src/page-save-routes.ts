import {
  ContentInspectError,
  findItemById,
  findItemByPath,
  findTrashedForId,
  loadRegisteredNests,
  mdastParser,
  pageDocumentOfText,
  refreshNestCatalog,
  restoreFromTrash,
  resolveLink,
  restorePageFile,
  runAction,
  savePageFile,
  textEditAction,
  textRevision,
  type PageDocument,
  type PageFileSaveOutcome,
  type PageFileSaveRequest,
  type PageHeadCache,
  type RegisteredNest,
} from "@nido/core";
import type {
  KeptBeforeLimits,
  PageRestoreAnswer,
  PageRestoreBody,
  PageSaveAnswer,
  PageSaveBody,
} from "@nido/core/content-contract";
import { Ajv } from "ajv";
import type { FastifyInstance, FastifyReply, FastifyRequest, FastifySchemaCompiler } from "fastify";
import { takeTurn } from "./action-turn.js";
import type { KeptIdMaps } from "./kept-id-maps.js";
import { createLookupRefresh, type LookupRefresh } from "./lookup-refresh.js";
import { posix } from "node:path";
import { NestQueue } from "./nest-queue.js";
import { createPageQueue, pageKey, type PageQueue } from "./page-queue.js";
import { PathLog, PathLogError, seenProperty } from "./path-log.js";
import { nestParamsSchema, withRegisteredNest, type NestParams } from "./registered-nest.js";
import { readWebTableColumnPadding } from "./web-settings.js";
import { askedBy } from "./change-sender.js";

/**
 * The largest save this route reads. A save that merges carries the Page's whole start text, and
 * a big paste or a select-all delete carries many blocks; the API's usual 1 MiB is too little.
 */
export const PAGE_SAVE_BODY_LIMIT = 64 * 1024 * 1024;

/**
 * How deep formatting may nest in a save: marks and links inside each other. The editor never
 * comes close. Core's Markdown writer slows sharply with depth (80 deep takes a second, 160 deep
 * 13s, and nothing else is answered meanwhile), so a body nested deeper is refused before
 * anything reads it.
 */
export const MAX_FORMATTING_DEPTH = 32;

/**
 * How deep blocks may nest in a save: lists in lists, quotes, callouts, any block inside a block,
 * the outermost block of an edit counting as 1. A body nested thousands deep would overflow the
 * schema check, which reads blocks by calling itself, so it's refused first.
 */
export const MAX_BLOCK_DEPTH = 32;

const nullableString = { type: ["string", "null"] } as const;

/** Request limits for pairs the editor hasn't shown yet. */
const keptBeforeLimits: KeptBeforeLimits = { pairs: 100, keys: 100, keyLength: 64 };
const keptKey = {
  type: "string",
  maxLength: keptBeforeLimits.keyLength,
  pattern: "^b[0-9]+(\\.[0-9]+)*$",
} as const;
const keptKeys = { type: "array", maxItems: keptBeforeLimits.keys, items: keptKey } as const;
const rowNumber = { type: "integer", minimum: 0 } as const;
const keptBeforeSchema = {
  type: "object",
  additionalProperties: false,
  required: ["revision", "keptBoth", "tableRows"],
  properties: {
    revision: { type: "string", minLength: 1, maxLength: 128 },
    keptBoth: {
      type: "array",
      maxItems: keptBeforeLimits.pairs,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["theirs", "mine"],
        properties: { theirs: keptKeys, mine: keptKeys },
      },
    },
    tableRows: {
      type: "array",
      maxItems: keptBeforeLimits.pairs,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["table", "rows"],
        properties: {
          table: keptKey,
          rows: {
            type: "array",
            maxItems: keptBeforeLimits.keys,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["kind", "theirs", "mine"],
              properties: { kind: { const: "kept-both" }, theirs: rowNumber, mine: rowNumber },
            },
          },
        },
      },
    },
  },
} as const;

/** How deep a save or restore body nests, as far as `bodyNesting` read it. */
export type BodyNesting = { formatting: number; blocks: number };

/**
 * Measure how deep the formatting and blocks of a save or restore body nest. Read every field,
 * including callout titles and table cells, and accept any shape, since this runs before schema
 * validation. Use an explicit stack so deeply nested input can't overflow the call stack.
 *
 * Count a formatting level for a node with a string `type` and a `children` array, such as marks
 * and links. Count a block for a string `kind` and no string `type`, which excludes callout data.
 * Stop at the first depth beyond `MAX_FORMATTING_DEPTH` or `MAX_BLOCK_DEPTH`, so a depth over its
 * limit means only "over".
 */
export function bodyNesting(body: unknown): BodyNesting {
  const deepest: BodyNesting = { formatting: 0, blocks: 0 };
  const pending: Array<{ value: unknown; at: BodyNesting }> = [
    { value: body, at: { formatting: 0, blocks: 0 } },
  ];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { value, at } = next;
    if (Array.isArray(value)) {
      for (const item of value) pending.push({ value: item, at });
      continue;
    }
    if (!isObject(value)) continue;
    const typed = typeof value.type === "string";
    const here = {
      formatting: at.formatting + (typed && Array.isArray(value.children) ? 1 : 0),
      blocks: at.blocks + (!typed && typeof value.kind === "string" ? 1 : 0),
    };
    deepest.formatting = Math.max(deepest.formatting, here.formatting);
    deepest.blocks = Math.max(deepest.blocks, here.blocks);
    if (here.formatting > MAX_FORMATTING_DEPTH || here.blocks > MAX_BLOCK_DEPTH) break;
    for (const [key, field] of Object.entries(value)) {
      // What sits beside `children` is at the depth of the thing that holds it.
      pending.push({ value: field, at: key === "children" ? here : at });
    }
  }
  return { ...deepest };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Refuses a body whose formatting or blocks nest past their limits. */
async function refuseDeepNesting(request: FastifyRequest, reply: FastifyReply) {
  const nesting = bodyNesting(request.body);
  const refusal =
    nesting.blocks > MAX_BLOCK_DEPTH
      ? {
          code: "blocks-too-deep",
          message: `Blocks are nested more than ${MAX_BLOCK_DEPTH} levels deep.`,
        }
      : nesting.formatting > MAX_FORMATTING_DEPTH
        ? {
            code: "formatting-too-deep",
            message: `Formatting is nested more than ${MAX_FORMATTING_DEPTH} levels deep.`,
          }
        : null;
  if (refusal) await reply.code(400).send({ error: refusal });
}

/**
 * Checks this route's body without changing it. Fastify's own validator turns a value into the
 * type the schema asks for when it can, so a text of `null` would be saved as an empty one.
 */
const exactValidator = new Ajv({ coerceTypes: false, removeAdditional: true, allErrors: false });
const exactly: FastifySchemaCompiler<object> = ({ schema }) => exactValidator.compile(schema);

/**
 * Validate `PageSaveBody` and its `PageEdit` values before passing them to Core. Omit
 * `additionalProperties: false` inside `oneOf` because Fastify strips unrecognized fields while
 * trying each branch. Testing a heading could erase a paragraph's `inline`.
 */
const saveBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["path", "id", "revision", "edits"],
  properties: {
    path: { type: "string", minLength: 1 },
    id: { type: "string", minLength: 1 },
    revision: { type: "string", minLength: 1 },
    startText: { type: "string" },
    startBom: { type: "boolean" },
    saveAnyway: { type: "boolean" },
    edits: { type: "array", items: { $ref: "#/definitions/edit" } },
    keptBefore: keptBeforeSchema,
  },
  definitions: {
    edit: {
      type: "object",
      additionalProperties: false,
      required: ["parent", "from", "to", "blocks"],
      properties: {
        parent: nullableString,
        from: { type: "integer", minimum: 0 },
        to: { type: "integer", minimum: 0 },
        blocks: { type: "array", items: { $ref: "#/definitions/block" } },
      },
    },
    block: {
      oneOf: [
        {
          type: "object",
          required: ["kind", "key"],
          properties: { kind: { const: "keep" }, key: { type: "string" } },
        },
        {
          type: "object",
          required: ["kind", "data", "continues", "children"],
          properties: {
            kind: { const: "new" },
            data: { $ref: "#/definitions/blockData" },
            continues: nullableString,
            children: { type: "array", items: { $ref: "#/definitions/block" } },
          },
        },
        {
          type: "object",
          required: ["kind", "text", "front"],
          properties: {
            kind: { const: "exact" },
            text: { type: "string" },
            front: { type: "string" },
          },
        },
      ],
    },
    blockData: {
      oneOf: [
        {
          type: "object",
          required: ["type", "depth", "inline"],
          properties: {
            type: { const: "heading" },
            depth: { enum: [1, 2, 3, 4, 5, 6] },
            inline: { $ref: "#/definitions/inlines" },
          },
        },
        {
          type: "object",
          required: ["type", "inline"],
          properties: { type: { const: "paragraph" }, inline: { $ref: "#/definitions/inlines" } },
        },
        {
          type: "object",
          required: ["type", "ordered", "start"],
          properties: {
            type: { const: "list" },
            ordered: { type: "boolean" },
            start: { type: ["integer", "null"], minimum: 0 },
          },
        },
        {
          type: "object",
          required: ["type", "checked", "inline"],
          properties: {
            type: { const: "list-item" },
            checked: { type: ["boolean", "null"] },
            inline: { $ref: "#/definitions/inlines" },
          },
        },
        {
          type: "object",
          required: ["type"],
          properties: { type: { enum: ["quote", "thematic-break"] } },
        },
        {
          type: "object",
          required: ["type", "lang", "text"],
          properties: { type: { const: "code" }, lang: nullableString, text: { type: "string" } },
        },
        {
          type: "object",
          required: ["type", "kind", "title"],
          properties: {
            type: { const: "callout" },
            kind: { type: "string", minLength: 1 },
            title: { $ref: "#/definitions/inlines" },
            readFrom: {
              type: "object",
              required: ["text", "front"],
              additionalProperties: false,
              properties: { text: { type: "string" }, front: { type: "string" } },
            },
          },
        },
        {
          type: "object",
          required: ["type", "name", "argument"],
          properties: {
            type: { const: "colon-fence" },
            name: { type: "string", minLength: 1 },
            argument: nullableString,
            readFrom: {
              type: "object",
              required: ["text", "front"],
              additionalProperties: false,
              properties: { text: { type: "string" }, front: { type: "string" } },
            },
          },
        },
        {
          type: "object",
          required: ["type", "text", "name"],
          properties: {
            type: { const: "source" },
            text: { type: "string" },
            name: nullableString,
          },
        },
        {
          type: "object",
          required: ["type", "align", "rows"],
          properties: {
            type: { const: "table" },
            align: { type: "array", items: { $ref: "#/definitions/tableAlign" } },
            rows: {
              type: "array",
              items: { type: "array", items: { $ref: "#/definitions/tableCell" } },
            },
          },
        },
      ],
    },
    tableCell: {
      oneOf: [
        {
          type: "object",
          required: ["kind", "row", "column"],
          properties: {
            kind: { const: "keep" },
            row: { type: "integer", minimum: 0 },
            column: { type: "integer", minimum: 0 },
          },
        },
        {
          type: "object",
          required: ["kind", "inline"],
          properties: { kind: { const: "new" }, inline: { $ref: "#/definitions/inlines" } },
        },
      ],
    },
    tableAlign: {
      oneOf: [
        {
          type: "object",
          required: ["kind", "column"],
          properties: { kind: { const: "keep" }, column: { type: "integer", minimum: 0 } },
        },
        {
          type: "object",
          required: ["kind", "align"],
          properties: {
            kind: { const: "new" },
            align: { enum: ["left", "center", "right", null] },
          },
        },
      ],
    },
    inlines: { type: "array", items: { $ref: "#/definitions/inline" } },
    inline: {
      oneOf: [
        {
          type: "object",
          required: ["type", "value"],
          properties: { type: { enum: ["text", "code"] }, value: { type: "string" } },
        },
        {
          type: "object",
          required: ["type", "children"],
          properties: {
            type: { enum: ["emphasis", "strong", "strike", "underline"] },
            children: { $ref: "#/definitions/inlines" },
          },
        },
        {
          type: "object",
          required: ["type", "href", "title", "children"],
          properties: {
            type: { const: "link" },
            href: { type: "string" },
            title: nullableString,
            children: { $ref: "#/definitions/inlines" },
          },
        },
        {
          type: "object",
          required: ["type"],
          properties: { type: { const: "break" } },
        },
        {
          type: "object",
          required: ["type", "source"],
          properties: {
            type: { enum: ["wiki-link", "image", "html"] },
            source: { type: "string" },
          },
        },
      ],
    },
  },
} as const;

/** `PageRestoreBody`, with the same edits as a save. */
const restoreBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["path", "id", "startText", "startBom", "edits"],
  properties: {
    path: { type: "string", minLength: 1 },
    ...seenProperty,
    id: { type: "string", minLength: 1 },
    startText: { type: "string" },
    startBom: { type: "boolean" },
    edits: saveBodySchema.properties.edits,
  },
  definitions: saveBodySchema.definitions,
} as const;

/** The HTTP status of each answer. Only `saved` and `restored` wrote anything. */
const ANSWER_STATUS: Record<PageSaveAnswer["status"] | PageRestoreAnswer["status"], number> = {
  saved: 200,
  restored: 201,
  "send-start-text": 409,
  "start-text-mismatch": 409,
  "changed-again": 409,
  "read-only": 409,
  "names-taken": 409,
  refused: 422,
  "not-permitted": 403,
  "not-found": 404,
};

type SavedPage = Extract<PageSaveAnswer, { status: "saved" }>;
/** The API adds the Nest ID and, when needed, the editor's document to Core's answer. */
type SavedText = Omit<SavedPage, "nestId">;

type PageSaveRoutesOptions = {
  homePath: string;
  headCache: PageHeadCache;
  idMaps: KeptIdMaps;
  /** Core's save. Tests pass one that answers what a real file can't be made to here. */
  save?: typeof savePageFile;
  /** Core's catalog refresh, after a restore. Tests pass one that finds the catalog busy. */
  refreshCatalog?: typeof refreshNestCatalog;
  /** Refreshes a Nest's catalog when a save misses a Page its record says is there. */
  refresh?: LookupRefresh;
  moves?: NestQueue;
  /** The writes to each page, shared with the routes that save a page's fields. */
  pageQueue?: PageQueue;
  counts?: PathLog;
};

/**
 * `POST /v1/nests/:nestId/items/document/edits` saves a Page's edits (`PageSaveBody`) and answers
 * a `PageSaveAnswer`. The Page is found at its path when the item there has its ID, else by that
 * ID in any Nest, IDs in Nido's records included, so a renamed or moved Page is still saved.
 * `POST /v1/nests/:nestId/items/document/restore` puts a deleted Page back (`PageRestoreBody`,
 * answered with a `PageRestoreAnswer`): from the Nest's trash when it's there, else rebuilt from
 * the text sent, or saves it when it's back already. Saves and restores of one Page wait for each
 * other, and for its field saves.
 */
export async function registerPageSaveRoutes(
  app: FastifyInstance,
  options: PageSaveRoutesOptions,
): Promise<void> {
  const {
    homePath,
    headCache,
    idMaps,
    save: saveFile = savePageFile,
    refreshCatalog = refreshNestCatalog,
    refresh = createLookupRefresh(),
    moves = new NestQueue(),
    pageQueue = createPageQueue(),
    counts = new PathLog(),
  } = options;
  const { queued } = pageQueue;
  /** The ID of the item at `path`, or null when nothing is there. */
  async function idAt(nest: RegisteredNest, path: string): Promise<string | null> {
    try {
      const item = await findItemByPath(nest.rootPath, path, {
        idMap: await idMaps.get(nest),
        headCache,
      });
      return item.id;
    } catch (error) {
      if (error instanceof ContentInspectError && error.code === "not-found") return null;
      throw error;
    }
  }

  /** Where the Page with `id` is: at `path` when that holds it, else wherever its ID is. */
  async function locate(nest: RegisteredNest, path: string, id: string) {
    if ((await idAt(nest, path)) === id) return { nest, path };
    const nests = await loadRegisteredNests(homePath);
    const lookup = await idMaps.lookup(nests);
    const found = await findItemById(homePath, id, {
      idMaps: lookup.idMaps,
      freshIdMap: lookup.freshIdMap,
      headCache,
      refresh,
    });
    lookup.keep();
    if ("missing" in found) return null;
    const owner = nests.find((candidate) => candidate.id === found.nestId);
    return owner ? { nest: owner, path: found.summary.path } : null;
  }

  /**
   * Build `own.document` only when Core read some of the editor's blocks differently.
   * Return `undefined` if the document isn't needed. If building it fails, return `null`
   * so the API leaves `own` out of the response.
   */
  async function ownDocument(
    nest: RegisteredNest,
    path: string,
    outcome: PageFileSaveOutcome,
  ): Promise<PageDocument | null | undefined> {
    if (outcome.status !== "saved" || !outcome.own?.retake.length) return undefined;
    // The file already includes outside edits. Parse the editor’s version separately
    // and resolve its links just as a normal Page read would.
    const { text, bom } = outcome.own;
    try {
      return await pageDocumentOfText(nest.rootPath, path, text, bom, {
        parser: mdastParser,
        resolveLink: async (pagePath, link) =>
          resolveLink(nest.rootPath, pagePath, link, {
            nestId: nest.id,
            idMap: await idMaps.get(nest),
          }),
      });
    } catch (error) {
      // The write succeeded. Without `own`, the editor falls back to the merged file.
      app.log.warn(
        { err: error, path },
        "Saved the page but couldn’t build the editor’s document. The response omits own.",
      );
      return null;
    }
  }

  /** Keep track of the Nest where we found the page so the response names the right Nest. */
  function pageOf(asked: RegisteredNest) {
    const page: { nest: RegisteredNest; document?: PageDocument | null } = { nest: asked };
    return {
      context: {
        folder: asked.rootPath,
        nestRoot: asked.rootPath,
        parser: mdastParser,
        // The editor doesn't send the user's Column padding setting.
        tableColumnPadding: () => readWebTableColumnPadding(homePath),
        findPage: async (path: string, id: string) => {
          const place = await locate(asked, path, id);
          if (!place) return null;
          page.nest = place.nest;
          return { nestRoot: place.nest.rootPath, path: place.path };
        },
        // Field edits queue by path. Use the same queue so text and field edits to the
        // same page file wait for each other.
        save: (...args: Parameters<typeof savePageFile>) =>
          queued(pageKey(page.nest, args[1]), async () => {
            const outcome = await saveFile(...args);
            page.document = await ownDocument(page.nest, args[1], outcome);
            return outcome;
          }),
      },
      saved({ own, path, ...saved }: SavedText): SavedPage {
        const answer: SavedPage = { ...saved, nestId: page.nest.id, path };
        const { document } = page;
        if (!own || document === null) return answer;
        return { ...answer, own: document ? { ...own, document } : own };
      },
    };
  }

  /** Saves `request` to the Page at `place`. */
  async function saveAt(
    place: { nest: RegisteredNest; path: string },
    request: PageFileSaveRequest,
  ): Promise<Exclude<PageSaveAnswer, { status: "not-found" }>> {
    // Also queue by path so document saves wait for field edits that use the path instead of the ID.
    return queued(pageKey(place.nest, place.path), () => saveFileAt(place, request));
  }

  async function saveFileAt(
    place: { nest: RegisteredNest; path: string },
    request: PageFileSaveRequest,
  ): Promise<Exclude<PageSaveAnswer, { status: "not-found" }>> {
    const outcome = await saveFile(place.nest.rootPath, place.path, request, {
      parser: mdastParser,
      // The saving person's setting; the editor doesn't send it.
      tableColumnPadding: await readWebTableColumnPadding(homePath),
    });
    if (outcome.status !== "saved") return outcome;
    const { revision, change, retake, report, own } = outcome;
    const saved: SavedPage = {
      status: "saved",
      nestId: place.nest.id,
      path: place.path,
      revision,
      change,
      retake,
      report,
    };
    if (own === undefined) return saved;
    const document = await ownDocument(place.nest, place.path, outcome);
    if (document === null) return saved;
    const answered = { revision: own.revision, change: own.change, retake: own.retake };
    return { ...saved, own: document ? { ...answered, document } : answered };
  }

  async function save(nest: RegisteredNest, body: PageSaveBody): Promise<PageSaveAnswer> {
    const { edits, ...rest } = body;
    const page = pageOf(nest);
    const answer = await runAction(
      textEditAction,
      { ...rest, blockEdits: edits },
      {
        ...page.context,
        // Keep lookup and writing together so the page can't move after we find it by ID.
        inTurn: (turn, task) => queued(body.id, () => takeTurn(moves, nest.id, turn, task)),
      },
    );
    return answer.status === "saved" ? page.saved(answer) : answer;
  }

  async function restore(
    nest: RegisteredNest,
    body: PageRestoreBody,
    asked: ReturnType<typeof askedBy>,
  ): Promise<PageRestoreAnswer> {
    const { startText, startBom, edits } = body;
    // A Page that's back already, here or elsewhere, is saved and merged: two files must never
    // carry one ID.
    const request = { revision: textRevision(startText, startBom), startText, startBom, edits };
    const found = await moves.share(nest.id, async () => {
      const place = await locate(nest, body.path, body.id);
      return place ? saveAt(place, request) : null;
    });
    if (found) return found;
    // A Page in this Nest's trash comes back from there, with its ID, its folder and its pictures,
    // beside whatever has its name now, as a rebuilt Page does; then the edits are saved on top.
    const trashed = await findTrashedForId(homePath, body.id, { nestId: nest.id });
    if (trashed && "trash" in trashed) {
      // Restore the page and apply its edits together so a move can't separate the two steps.
      return moves.run(
        nest.id,
        async (): Promise<PageRestoreAnswer> => {
          let back;
          try {
            back = await restoreFromTrash(nest.rootPath, trashed.trash.entryId, {
              ...asked,
              ifTaken: "keep-both",
            });
          } finally {
            idMaps.forget(nest.id);
          }
          const saved = await saveAt({ nest, path: back.path }, request);
          const { path, beside } = back;
          // The Page is back either way: the answer says where, with the save's failure.
          if (saved.status !== "saved") return { ...saved, restored: { path, beside } };
          const { revision, change, retake } = saved;
          return { status: "restored", nestId: nest.id, path, beside, revision, change, retake };
        },
        [],
      );
    }
    return moves.share(nest.id, async (): Promise<PageRestoreAnswer> => {
      // Restore the page under its original name in its parent’s current folder. If we can’t locate
      // the parent, use the folder in the request. The “Keep both” option prevents the restore from
      // overwriting another item.
      const sent = posix.dirname(body.path);
      let folder = sent;
      try {
        folder = counts.follow(nest.id, sent, body.seen);
      } catch (error) {
        if (!(error instanceof PathLogError)) throw error;
      }
      const outcome = await restorePageFile(
        nest.rootPath,
        posix.join(folder, posix.basename(body.path)),
        { startText, startBom, edits },
        { parser: mdastParser, tableColumnPadding: await readWebTableColumnPadding(homePath) },
      );
      if (outcome.status !== "restored") return outcome;
      const { path, beside, revision, change, retake } = outcome;
      // In Git repositories only Nido's records hold the ID. Tell the catalog this new file is
      // the same item so it regains its ID. The file is already written. Reporting a busy catalog
      // as a failed restore would make Web restore a second copy.
      try {
        await refreshCatalog(nest.rootPath, {
          source: "nido-operation",
          intents: [{ type: "restore", id: body.id, path }],
        });
      } catch (error) {
        app.log.warn({ err: error, path }, "The catalog didn't take the restored item's ID back.");
      }
      return { status: "restored", nestId: nest.id, path, beside, revision, change, retake };
    });
  }

  app.post<{ Params: NestParams; Body: PageSaveBody }>(
    "/v1/nests/:nestId/items/document/edits",
    {
      bodyLimit: PAGE_SAVE_BODY_LIMIT,
      schema: { params: nestParamsSchema, body: saveBodySchema },
      validatorCompiler: exactly,
      // Before the schema check, which reads nesting by calling itself.
      preValidation: refuseDeepNesting,
    },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) => {
        const answer = await save(nest, request.body);
        return reply.code(ANSWER_STATUS[answer.status]).send(answer);
      }),
  );

  app.post<{ Params: NestParams; Body: PageRestoreBody }>(
    "/v1/nests/:nestId/items/document/restore",
    {
      bodyLimit: PAGE_SAVE_BODY_LIMIT,
      schema: { params: nestParamsSchema, body: restoreBodySchema },
      validatorCompiler: exactly,
      preValidation: refuseDeepNesting,
    },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) => {
        const answer = await queued(request.body.id, () =>
          restore(nest, request.body, askedBy(request)),
        );
        return reply.code(ANSWER_STATUS[answer.status]).send(answer);
      }),
  );
}
