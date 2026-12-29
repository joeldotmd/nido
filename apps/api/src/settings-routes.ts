import {
  SETTING_CLIENTS,
  updateSettings,
  watchSettings,
  type SettingClient,
  type SettingsSnapshot,
  type SettingsWatcher,
} from "@nido/core";
import type { FastifyInstance } from "fastify";
import { openServerSentEvents, type ServerSentEventStream } from "./server-sent-events.js";
import { routeAction } from "./route-actions.js";

type SettingsRoutesOptions = {
  homePath: string;
  /** Saves wait for shared settings to take effect before returning. */
  applySettings?: (snapshot: SettingsSnapshot) => Promise<void>;
};

type SettingsQuery = {
  /** Resolves the snapshot for this client, its block first. Without it, the shared values. */
  client?: SettingClient;
};

const settingsQuerySchema = {
  type: "object",
  additionalProperties: false,
  properties: { client: { type: "string", enum: SETTING_CLIENTS } },
} as const;

/** One client's watcher and open streams. */
type ClientChannel = { watcher: SettingsWatcher; streams: Set<ServerSentEventStream> };

/**
 * `GET /v1/settings`, `PATCH /v1/settings` and `GET /v1/settings/events`, each resolved for the
 * `client` asked for. Every open events stream gets a `snapshot` event when it connects and again
 * whenever settings.json changes, whoever changed it.
 *
 * `PATCH` takes `{"set": {"<key>": <value>}}`, `{"unset": ["<key>"]}` and, to change one interface
 * icon override, `{"iconOverride": {"theme", "role", "icon"}}` with `icon: null` to remove it,
 * and to change one folder's Contents mode layout, `{"folderLayout": {"id", "layout"}}` with
 * `layout: null` to remove it (Core's `SettingsEditInputSchema` checks them), plus an optional `client`, which saves the keys
 * a client may set in its block. It answers with the new snapshot. A refused edit is 400
 * `invalid-edit`; a file Core can't edit is 409 `settings-file-invalid` or `settings-conflict`.
 */
export async function registerSettingsRoutes(
  app: FastifyInstance,
  options: SettingsRoutesOptions,
): Promise<void> {
  const openChannel = async (client?: SettingClient): Promise<ClientChannel> => {
    const streams = new Set<ServerSentEventStream>();
    const broadcast = (snapshot: SettingsSnapshot) => {
      for (const stream of streams) {
        stream.send("snapshot", snapshot, snapshot.revision ?? undefined);
      }
      // The next change or restart retries failed updates.
      if (client === undefined) void options.applySettings?.(snapshot).catch(() => undefined);
    };
    return { watcher: await watchSettings(options.homePath, broadcast, { client }), streams };
  };
  // `shared` answers without a client.
  const channels: Record<"shared" | SettingClient, ClientChannel> = {
    shared: await openChannel(),
    web: await openChannel("web"),
    cli: await openChannel("cli"),
  };
  // The saved inactivity limit still applies if startup cannot refresh it.
  await options.applySettings?.(channels.shared.watcher.current()).catch(() => undefined);
  const channelFor = (client: SettingClient | null | undefined) => channels[client ?? "shared"];

  // Open streams would keep `app.close()` waiting, so end them first.
  app.addHook("preClose", async () => {
    for (const { streams } of Object.values(channels)) for (const stream of streams) stream.close();
  });
  app.addHook("onClose", async () => {
    for (const { watcher } of Object.values(channels)) watcher.close();
  });

  app.get<{ Querystring: SettingsQuery }>(
    "/v1/settings",
    { ...routeAction("settings.read"), schema: { querystring: settingsQuerySchema } },
    (request) => channelFor(request.query.client).watcher.refresh(),
  );

  // Core checks the body, including its optional `client`.
  app.patch("/v1/settings", routeAction("settings.change"), async (request) => {
    const saved = await updateSettings(options.homePath, request.body);
    // Every client's streams hear about the save now, not only after the file watcher fires.
    const own = channelFor(saved.client);
    const others = Object.values(channels).filter((channel) => channel !== own);
    const [snapshot] = await Promise.all([
      own.watcher.refresh(),
      ...others.map(({ watcher }) => watcher.refresh()),
    ]);
    await options.applySettings?.(channels.shared.watcher.current());
    return snapshot;
  });

  app.get<{ Querystring: SettingsQuery }>(
    "/v1/settings/events",
    { ...routeAction("settings.read"), schema: { querystring: settingsQuerySchema } },
    async (request, reply) => {
      const { watcher, streams } = channelFor(request.query.client);
      const stream = openServerSentEvents(reply);
      streams.add(stream);
      stream.onClose(() => streams.delete(stream));
      try {
        stream.send("snapshot", await watcher.refresh());
      } catch {
        stream.close();
      }
    },
  );
}
