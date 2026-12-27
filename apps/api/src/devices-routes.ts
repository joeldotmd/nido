import type { Access } from "@nido/core";
import type { DeviceList, NewDeviceCode } from "@nido/core/content-contract";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { EndSignedOut } from "./request-sender.js";
import { routeAction } from "./route-actions.js";
import { clearedSessionCookie } from "./session-cookie.js";

type DeviceParams = { id: string };

const paramsSchema = {
  type: "object",
  required: ["id"],
  properties: { id: { type: "string", maxLength: 100 } },
} as const;

const ownSession = ({ sender }: FastifyRequest) =>
  sender?.kind === "browser" ? sender.session : undefined;

export async function registerDevicesRoutes(
  app: FastifyInstance,
  access: Access,
  endSignedOut: EndSignedOut,
): Promise<void> {
  app.get("/v1/devices", routeAction("devices.read"), async (request): Promise<DeviceList> => {
    const own = ownSession(request);
    const devices = (await access.devices()).map((device) => ({
      ...device,
      current: device.id === own,
    }));
    return { devices: devices.sort((a, b) => Number(b.current) - Number(a.current)) };
  });

  app.delete<{ Params: DeviceParams }>(
    "/v1/devices/:id",
    { ...routeAction("devices.sign-out"), schema: { params: paramsSchema } },
    async (request, reply) => {
      const { id } = request.params;
      try {
        await access.signOut(id);
      } finally {
        await endSignedOut(reply);
      }
      if (request.sender?.kind === "browser" && request.sender.session === id) {
        // Replace any cookie renewal from the session check.
        reply.raw.removeHeader("set-cookie");
        reply.header("set-cookie", clearedSessionCookie(request.sender));
      }
      return {};
    },
  );

  app.post("/v1/devices/codes", routeAction("devices.add"), async (request, reply) => {
    const { id, link, code, expiresAt } = await access.pair(ownSession(request));
    const origin = request.sender?.kind === "browser" ? request.sender.origin : null;
    const answer: NewDeviceCode = {
      id,
      code,
      link: origin === null ? null : `${origin}/signin#${link}`,
      expiresInMs: expiresAt - Date.now(),
    };
    return reply.header("cache-control", "no-store").send(answer);
  });

  app.get<{ Params: DeviceParams }>(
    "/v1/devices/codes/:id",
    { ...routeAction("devices.read"), schema: { params: paramsSchema } },
    (request) => access.pairingStatus(request.params.id),
  );

  app.delete<{ Params: DeviceParams }>(
    "/v1/devices/codes/:id",
    { ...routeAction("devices.add"), schema: { params: paramsSchema } },
    async (request) => {
      await access.endPairing(request.params.id);
      return {};
    },
  );
}
