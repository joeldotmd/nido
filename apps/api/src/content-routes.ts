import {
  DEFAULT_HIDDEN_RULES,
  inspectAction,
  listAction,
  readAction,
  runAction,
  treeAction,
  type ActionContext,
} from "@nido/core";
import type { FastifyInstance } from "fastify";
import { nestParamsSchema, withRegisteredNest, type NestParams } from "./registered-nest.js";
import { readTrashRetention } from "./web-settings.js";

type ContentRoutesOptions = {
  homePath: string;
};

type ContentQuery = {
  path?: string;
};

type TreeQuery = ContentQuery & {
  depth?: number;
  maxEntries?: number;
  hideGitIgnored?: boolean;
  internal?: boolean;
};

const contentQuerySchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    path: { type: "string", minLength: 1 },
  },
} as const;

const treeQuerySchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    path: { type: "string", minLength: 1 },
    depth: { type: "integer", minimum: 0 },
    maxEntries: { type: "integer", minimum: 1 },
    hideGitIgnored: { type: "boolean" },
    internal: { type: "boolean" },
  },
} as const;

function contentPath(query: ContentQuery): string {
  return query.path ?? ".";
}

function treeContext(folder: string, { hideGitIgnored }: TreeQuery): ActionContext {
  if (hideGitIgnored === undefined) return { folder };
  return { folder, hidden: { ...DEFAULT_HIDDEN_RULES, hideGitIgnored } };
}

export async function registerContentRoutes(
  app: FastifyInstance,
  options: ContentRoutesOptions,
): Promise<void> {
  app.get<{ Params: NestParams; Querystring: ContentQuery }>(
    "/v1/nests/:nestId/content/inspect",
    {
      schema: { params: nestParamsSchema, querystring: contentQuerySchema },
    },
    async (request, reply) =>
      withRegisteredNest(options.homePath, request.params.nestId, reply, (nest) =>
        runAction(inspectAction, { path: contentPath(request.query) }, { folder: nest.rootPath }),
      ),
  );

  app.get<{ Params: NestParams; Querystring: ContentQuery }>(
    "/v1/nests/:nestId/content/list",
    {
      schema: { params: nestParamsSchema, querystring: contentQuerySchema },
    },
    async (request, reply) =>
      withRegisteredNest(options.homePath, request.params.nestId, reply, async (nest) => {
        const { entries } = await runAction(
          listAction,
          { path: contentPath(request.query) },
          { folder: nest.rootPath },
        );
        return { entries: entries.map(({ entry }) => entry) };
      }),
  );

  app.get<{ Params: NestParams; Querystring: TreeQuery }>(
    "/v1/nests/:nestId/content/tree",
    {
      schema: { params: nestParamsSchema, querystring: treeQuerySchema },
    },
    async (request, reply) =>
      withRegisteredNest(options.homePath, request.params.nestId, reply, (nest) =>
        runAction(
          treeAction,
          {
            path: contentPath(request.query),
            depth: request.query.depth,
            maxEntries: request.query.maxEntries,
            includeInternal: request.query.internal,
          },
          treeContext(nest.rootPath, request.query),
        ),
      ),
  );

  app.get<{ Params: NestParams; Querystring: ContentQuery }>(
    "/v1/nests/:nestId/content/read",
    {
      schema: { params: nestParamsSchema, querystring: contentQuerySchema },
    },
    async (request, reply) =>
      withRegisteredNest(options.homePath, request.params.nestId, reply, async (nest) =>
        runAction(
          readAction,
          { path: contentPath(request.query) },
          {
            folder: nest.rootPath,
            nestRoot: nest.rootPath,
            trashRetention: await readTrashRetention(options.homePath),
          },
        ),
      ),
  );
}
