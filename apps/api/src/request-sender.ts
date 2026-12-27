import type { Access } from "@nido/core";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { isFromOwnPage, isThisComputer, requestHost } from "./request-address.js";
import { isOpenAction } from "./route-actions.js";
import { sessionCookie, sessionTokens } from "./session-cookie.js";

export type RequestSender =
  { kind: "browser"; session: string; browser: string } | { kind: "nido-program" };

declare module "fastify" {
  interface FastifyRequest {
    sender: RequestSender | null;
  }
}

const MAX_TOKENS = 4;

const isApiPath = (url: string) => /^\/v1(?:[/?]|$)/.test(url);

async function isNidoProgram(request: FastifyRequest, access: Access): Promise<boolean> {
  const { authorization, origin } = request.headers;
  const key = /^Bearer ([\w-]{1,100})$/.exec(authorization ?? "")?.[1];
  if (key === undefined || origin !== undefined || !isThisComputer(request.headers)) return false;
  return access.isProgramKey(key);
}

type Found = RequestSender | "not-signed-in" | "other-address";

async function findSender(
  request: FastifyRequest,
  reply: FastifyReply,
  access: Access,
): Promise<Found> {
  if (await isNidoProgram(request, access)) return { kind: "nido-program" };
  const host = requestHost(request.headers);
  for (const token of sessionTokens(request.headers.cookie, host).slice(0, MAX_TOKENS)) {
    const session = await access.sessionFor(token, host);
    if (!session) continue;
    if (!isFromOwnPage(request.method, request.headers, session.origin)) return "other-address";
    if (access.use(session).renewCookie) {
      reply.raw.setHeader("set-cookie", sessionCookie(token, session));
    }
    return { kind: "browser", session: session.id, browser: session.browser };
  }
  return "not-signed-in";
}

export function requireSender(app: FastifyInstance, access: Access): void {
  app.decorateRequest("sender", null);
  app.addHook("onRequest", async (request, reply) => {
    const { action } = request.routeOptions.config;
    // The static file wildcard also matches unknown API paths. Keep those behind sign-in.
    const isWebApp = request.is404 || action === "open.web-app";
    if (isWebApp ? !isApiPath(request.url) : isOpenAction(action)) return;
    const found = await findSender(request, reply, access);
    if (typeof found === "object") {
      request.sender = found;
      return;
    }
    if (found === "other-address") {
      return reply.code(403).send({
        error: {
          code: "other-address",
          message: "Unable to verify that this request came from the Web app.",
        },
      });
    }
    return reply.code(401).send({
      error: {
        code: "not-signed-in",
        message: "Unable to accept this request without a signed-in browser or a valid API key.",
      },
    });
  });
}
