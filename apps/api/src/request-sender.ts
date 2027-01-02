import type { Access } from "@nido/core";
import type { ServerResponse } from "node:http";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { isFromOwnPage, isThisComputer, requestHost } from "./request-address.js";
import { isOpenAction } from "./route-actions.js";
import { sessionCookie, sessionTokens } from "./session-cookie.js";

export type RequestSender =
  | { kind: "browser"; session: string; browser: string; host: string; origin: string }
  | { kind: "nido-program" };

declare module "fastify" {
  interface FastifyRequest {
    /** Set before signing a browser out, so the answer can still clear its cookie. */
    keepAnswerOpen: boolean;
    sender: RequestSender | null;
  }
}

const isApiPath = (url: string) => /^\/v1(?:[/?]|$)/.test(url);

async function nidoProgramKey(request: FastifyRequest, access: Access): Promise<string | null> {
  const { authorization, origin } = request.headers;
  const key = /^Bearer ([\w-]{1,100})$/.exec(authorization ?? "")?.[1];
  if (key === undefined || origin !== undefined || !isThisComputer(request.headers)) return null;
  return (await access.isProgramKey(key)) ? key : null;
}

/** Keep the original session ID or key so we can recheck it while the response is open. */
type Pass = { session: string } | { key: string };

type Found = { sender: RequestSender; pass: Pass } | "not-signed-in" | "other-address";

async function findSender(
  request: FastifyRequest,
  reply: FastifyReply,
  access: Access,
): Promise<Found> {
  const key = await nidoProgramKey(request, access);
  if (key !== null) return { sender: { kind: "nido-program" }, pass: { key } };
  const host = requestHost(request.headers);
  // A page on another port can set cookies with the same name ahead of the session cookie.
  for (const token of sessionTokens(request.headers.cookie, host)) {
    const session = await access.sessionFor(token, host);
    if (!session) continue;
    if (!isFromOwnPage(request.method, request.headers, session.origin)) return "other-address";
    if (access.use(session).renewCookie) {
      reply.raw.setHeader("set-cookie", sessionCookie(token, session));
    }
    const { id, browser, origin } = session;
    return {
      sender: { kind: "browser", session: id, browser, host, origin },
      pass: { session: id },
    };
  }
  return "not-signed-in";
}

/** Closes responses when their session ends or their key changes, except those kept open. */
export type EndSignedOut = () => Promise<void>;

const CHECK_OPEN_ANSWERS_MS = 30_000;

export const OTHER_SENDER = { error: { code: "other-sender", message: "Request refused." } };
export const NOT_SIGNED_IN = { error: { code: "not-signed-in", message: "Not signed in." } };

export function requireSender(
  app: FastifyInstance,
  access: Access,
  checkEveryMs = CHECK_OPEN_ANSWERS_MS,
): EndSignedOut {
  const open = new Map<ServerResponse, { pass: Pass; request: FastifyRequest }>();
  const endSignedOut: EndSignedOut = async () => {
    if (open.size === 0) return;
    // A browser that signs in while we wait may be missing from the IDs.
    // Reading open afterward could cut off its first request.
    const opened = [...open];
    const signedIn = await access.signedInIds();
    for (const [response, { pass, request }] of opened) {
      const valid =
        "key" in pass ? await access.isProgramKey(pass.key) : signedIn.has(pass.session);
      if (!valid && !request.keepAnswerOpen) response.destroy();
    }
  };
  // Live updates can continue without another request to check the session or key.
  const timer = setInterval(() => void endSignedOut().catch(() => undefined), checkEveryMs);
  timer.unref();
  app.addHook("onClose", async () => clearInterval(timer));

  app.decorateRequest("sender", null);
  app.decorateRequest("keepAnswerOpen", false);
  app.addHook("onRequest", async (request, reply) => {
    const { action } = request.routeOptions.config;
    // The static file wildcard also matches unknown API paths. Keep those behind sign-in.
    const isWebApp = request.is404 || action === "open.web-app";
    if (isWebApp ? !isApiPath(request.url) : isOpenAction(action)) return;
    const found = await findSender(request, reply, access);
    if (typeof found === "object") {
      request.sender = found.sender;
      // If the client disconnected during the check, we may have missed the only `close` event.
      if (!reply.raw.closed && !reply.raw.destroyed) {
        open.set(reply.raw, { pass: found.pass, request });
        reply.raw.once("close", () => open.delete(reply.raw));
      }
      return;
    }
    if (found === "other-address") {
      return reply.code(403).send({
        error: {
          code: "other-address",
          message: "Request refused.",
        },
      });
    }
    return reply.code(401).send(NOT_SIGNED_IN);
  });
  return endSignedOut;
}
