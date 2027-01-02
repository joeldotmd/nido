import { connectedAppForScreen, type ConnectedApps } from "@nido/core";
import type { ConnectedAppList } from "@nido/core/content-contract";
import type { FastifyInstance } from "fastify";

const paramsSchema = {
  type: "object",
  required: ["id"],
  properties: { id: { type: "string", maxLength: 100 } },
} as const;

export async function registerAppsRoutes(app: FastifyInstance, apps: ConnectedApps): Promise<void> {
  app.get("/v1/apps", async (): Promise<ConnectedAppList> => {
    return { apps: (await apps.list()).map(connectedAppForScreen) };
  });

  app.delete<{ Params: { id: string } }>(
    "/v1/apps/:id",
    { schema: { params: paramsSchema } },
    async (request) => {
      await apps.remove(request.params.id, "settings");
      return {};
    },
  );
}
