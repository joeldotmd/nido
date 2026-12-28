import { loadRegisteredNests, type RegisteredNest } from "@nido/core";
import type { FastifyReply } from "fastify";

export type NestParams = {
  nestId: string;
};

export const nestParamsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["nestId"],
  properties: {
    nestId: { type: "string", minLength: 1 },
  },
} as const;

/** One Nest-relative path, as a query or a body. */
export type PathQuery = {
  path: string;
};

export const pathSchema = {
  type: "object",
  additionalProperties: false,
  required: ["path"],
  properties: { path: { type: "string", minLength: 1 } },
} as const;

async function resolveNest(homePath: string, nestId: string) {
  const nests = await loadRegisteredNests(homePath);
  return nests.find((nest) => nest.id === nestId) ?? null;
}

/** Return null if the Home has no Nest registered under this ID. */
export async function nestRootOf(homePath: string, nestId: string): Promise<string | null> {
  return (await resolveNest(homePath, nestId))?.rootPath ?? null;
}

/** Answers 404 `nest-not-found`. */
export function nestNotFound(reply: FastifyReply): FastifyReply {
  return reply.code(404).send({ error: { code: "nest-not-found" } });
}

/** Runs `operation` on the registered Nest, or answers 404 `nest-not-found`. */
export async function withRegisteredNest<Result>(
  homePath: string,
  nestId: string,
  reply: FastifyReply,
  operation: (nest: RegisteredNest) => Promise<Result>,
): Promise<Result | FastifyReply> {
  const nest = await resolveNest(homePath, nestId);
  return nest ? operation(nest) : nestNotFound(reply);
}
