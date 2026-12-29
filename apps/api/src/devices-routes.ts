import type { Access } from "@nido/core";
import type { DeviceList, NewDeviceCode } from "@nido/core/content-contract";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { LOOPBACK_HOSTNAMES } from "./loopback-guard.js";
import { NOT_SIGNED_IN, type EndSignedOut } from "./request-sender.js";
import { routeAction } from "./route-actions.js";
import { clearedSessionCookie } from "./session-cookie.js";

type DeviceParams = { id: string };

const paramsSchema = {
  type: "object",
  required: ["id"],
  properties: { id: { type: "string", maxLength: 100 } },
} as const;

const OTHER_SENDER = { error: { code: "other-sender", message: "Request refused." } };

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
      // The regular check can run before this request is answered.
      request.keepAnswerOpen = true;
      try {
        await access.signOut(id);
      } finally {
        await endSignedOut();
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
    const { sender } = request;
    // Replacing a leaked API key would not end browser sessions created with it.
    if (sender?.kind !== "browser") return reply.code(403).send(OTHER_SENDER);
    const made = await access.pair(sender.session);
    if (!made) return reply.code(401).send(NOT_SIGNED_IN);
    const { id, link, code, expiresAt } = made;
    const onlyHere = LOOPBACK_HOSTNAMES.includes(new URL(sender.origin).hostname);
    const answer: NewDeviceCode = {
      id,
      code,
      link: onlyHere ? null : `${sender.origin}/signin#${link}`,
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
