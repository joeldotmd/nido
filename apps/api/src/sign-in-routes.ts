import { browserName, type Access } from "@nido/core";
import type { FastifyInstance } from "fastify";
import { isThisComputer, requestHost, signInOrigin, visitorOf } from "./request-address.js";
import { routeAction } from "./route-actions.js";
import { sessionCookie } from "./session-cookie.js";

const proof = { type: "string", minLength: 1, maxLength: 100 } as const;

const healthSchema = {
  querystring: {
    type: "object",
    properties: { challenge: { type: "string", pattern: "^[\\w-]{43}$" } },
  },
} as const;

const signInSchema = {
  body: {
    oneOf: [
      {
        type: "object",
        additionalProperties: false,
        required: ["link"],
        properties: { link: proof },
      },
      {
        type: "object",
        additionalProperties: false,
        required: ["code"],
        properties: { code: proof },
      },
    ],
  },
} as const;

// Give no clue whether a failed link was ever valid.
const REFUSED = {
  "wrong-link": "The link didn't work. Get a new code below.",
  "wrong-code": "That code didn't work. Please try again.",
  "too-many-tries": "Too many tries. Try again in 1 minute.",
} as const;

export async function registerSignInRoutes(app: FastifyInstance, access: Access): Promise<void> {
  app.get<{ Querystring: { challenge?: string } }>(
    "/v1/health",
    { ...routeAction("open.health"), schema: healthSchema },
    async ({ query: { challenge }, headers }) => ({
      status: "ok",
      ...(challenge !== undefined &&
        isThisComputer(headers) && { proof: await access.proveProgramKey(challenge) }),
    }),
  );

  app.post<{ Body: { link: string } | { code: string } }>(
    "/v1/sign-in",
    { ...routeAction("open.sign-in"), schema: signInSchema, bodyLimit: 1024 },
    async (request, reply) => {
      const { headers } = request;
      const origin = signInOrigin(headers);
      if (origin === null) {
        return reply.code(403).send({
          error: {
            code: "other-address",
            message: "Unable to verify that this request came from the Web app.",
          },
        });
      }
      const result = await access.signIn({
        proof: request.body,
        visitor: visitorOf(headers),
        browser: browserName(headers["user-agent"]),
        origin,
        host: requestHost(headers),
      });
      reply.header("cache-control", "no-store");
      if (result.status === "signed-in") {
        return reply.header("set-cookie", sessionCookie(result.token, result.session)).send({});
      }
      const error = { code: result.status, message: REFUSED[result.status] };
      if (result.status !== "too-many-tries") return reply.code(401).send({ error });
      const retryAfterSeconds = Math.ceil(result.retryAfterMs / 1000);
      return reply
        .code(429)
        .header("retry-after", retryAfterSeconds)
        .send({ error: { ...error, retryAfterSeconds } });
    },
  );
}
