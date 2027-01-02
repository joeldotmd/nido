import { connectedAppForScreen, type ConnectedApps } from "@nido/core";
import type { AppRequest, ConnectedApp, ConnectedAppList } from "@nido/core/content-contract";
import type { FastifyInstance } from "fastify";
import { OTHER_SENDER } from "./request-sender.js";

const paramsSchema = {
  type: "object",
  required: ["id"],
  properties: { id: { type: "string", maxLength: 100 } },
} as const;

const codeParamsSchema = {
  type: "object",
  required: ["code"],
  properties: { code: { type: "string", maxLength: 100 } },
} as const;

const changesBodySchema = {
  type: "object",
  required: ["allowed"],
  additionalProperties: false,
  properties: { allowed: { type: "boolean" } },
} as const;

const NOT_CONNECTED = { error: { code: "not-connected", message: "App not connected." } };

export async function registerAppsRoutes(app: FastifyInstance, apps: ConnectedApps): Promise<void> {
  app.get("/v1/apps", async (): Promise<ConnectedAppList> => {
    return { apps: (await apps.list()).map((listed) => connectedAppForScreen(listed)) };
  });

  app.delete<{ Params: { id: string } }>(
    "/v1/apps/:id",
    { schema: { params: paramsSchema } },
    async (request) => {
      await apps.remove(request.params.id, "settings");
      return {};
    },
  );

  app.patch<{ Params: { id: string }; Body: { allowed: boolean } }>(
    "/v1/apps/:id",
    { schema: { params: paramsSchema, body: changesBodySchema } },
    async (request, reply): Promise<ConnectedApp | void> => {
      const { allowed } = request.body;
      // An app on this computer can read the program key, so the key can't allow changes.
      if (allowed && request.sender?.kind !== "browser") return reply.code(403).send(OTHER_SENDER);
      const changed = await apps.setChanges(request.params.id, allowed, "settings");
      return changed ? connectedAppForScreen(changed) : reply.code(404).send(NOT_CONNECTED);
    },
  );

  app.get<{ Params: { code: string } }>(
    "/v1/apps/requests/:code",
    { schema: { params: codeParamsSchema } },
    (request): Promise<AppRequest> => apps.requestFor(request.params.code),
  );

  app.post<{ Params: { code: string }; Body: { allowed: boolean } }>(
    "/v1/apps/requests/:code",
    { schema: { params: codeParamsSchema, body: changesBodySchema } },
    async (request, reply): Promise<AppRequest | void> => {
      if (request.sender?.kind !== "browser") return reply.code(403).send(OTHER_SENDER);
      return apps.answerRequest(request.params.code, request.body.allowed);
    },
  );
}
