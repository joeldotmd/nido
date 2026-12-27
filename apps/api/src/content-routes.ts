import {
  DEFAULT_HIDDEN_RULES,
  inspectContent,
  listContent,
  readContentOrTrashed,
  treeContentWithSummary,
  type ContentTraversalOptions,
} from "@nido/core";
import type { FastifyInstance } from "fastify";
import { nestParamsSchema, withRegisteredNest, type NestParams } from "./registered-nest.js";
import { readTrashRetention } from "./web-settings.js";
import { routeAction } from "./route-actions.js";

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

function treeOptions(query: TreeQuery): ContentTraversalOptions {
  const options: ContentTraversalOptions = {};
  if (query.depth !== undefined) options.maxDepth = query.depth;
  if (query.maxEntries !== undefined) options.maxEntries = query.maxEntries;
  if (query.hideGitIgnored !== undefined) {
    options.hidden = { ...DEFAULT_HIDDEN_RULES, hideGitIgnored: query.hideGitIgnored };
  }
  if (query.internal !== undefined) {
    options.includeSystem = query.internal;
    options.includeRepositoryInternal = query.internal;
  }
  return options;
}

export async function registerContentRoutes(
  app: FastifyInstance,
  options: ContentRoutesOptions,
): Promise<void> {
  app.get<{ Params: NestParams; Querystring: ContentQuery }>(
    "/v1/nests/:nestId/content/inspect",
    {
      ...routeAction("content.read"),
      schema: { params: nestParamsSchema, querystring: contentQuerySchema },
    },
    async (request, reply) =>
      withRegisteredNest(options.homePath, request.params.nestId, reply, (nest) =>
        inspectContent(nest.rootPath, contentPath(request.query)),
      ),
  );

  app.get<{ Params: NestParams; Querystring: ContentQuery }>(
    "/v1/nests/:nestId/content/list",
    {
      ...routeAction("content.read"),
      schema: { params: nestParamsSchema, querystring: contentQuerySchema },
    },
    async (request, reply) =>
      withRegisteredNest(options.homePath, request.params.nestId, reply, async (nest) => ({
        entries: await listContent(nest.rootPath, contentPath(request.query)),
      })),
  );

  app.get<{ Params: NestParams; Querystring: TreeQuery }>(
    "/v1/nests/:nestId/content/tree",
    {
      ...routeAction("content.read"),
      schema: { params: nestParamsSchema, querystring: treeQuerySchema },
    },
    async (request, reply) =>
      withRegisteredNest(options.homePath, request.params.nestId, reply, (nest) =>
        treeContentWithSummary(
          nest.rootPath,
          contentPath(request.query),
          treeOptions(request.query),
        ),
      ),
  );

  app.get<{ Params: NestParams; Querystring: ContentQuery }>(
    "/v1/nests/:nestId/content/read",
    {
      ...routeAction("content.read"),
      schema: { params: nestParamsSchema, querystring: contentQuerySchema },
    },
    async (request, reply) =>
      withRegisteredNest(options.homePath, request.params.nestId, reply, async (nest) =>
        readContentOrTrashed(nest.rootPath, contentPath(request.query), {
          nestRoot: nest.rootPath,
          retention: await readTrashRetention(options.homePath),
        }),
      ),
  );
}
