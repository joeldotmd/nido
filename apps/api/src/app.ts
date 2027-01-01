import {
  accessStateFolder,
  createAudioDetailsCache,
  createPageHeadCache,
  loadRegisteredNests,
  openAccess,
  openConnectedApps,
  unusedLimitDays,
} from "@nido/core";
import Fastify, { type FastifyInstance } from "fastify";
import { registerBlockMoveRoutes } from "./block-move-routes.js";
import { registerCatalogRoutes } from "./catalog-routes.js";
import { stampChangePosition } from "./change-position.js";
import { registerChatsRoutes } from "./chats-routes.js";
import { chatsServiceSocket, createChatsServiceClient } from "./chats-service-client.js";
import { registerCollectionRoutes } from "./collection-routes.js";
import { compressJsonAnswer } from "./compressed-answers.js";
import { registerContentRoutes } from "./content-routes.js";
import { registerCreateRoutes } from "./create-routes.js";
import { NestQueue } from "./nest-queue.js";
import { registerPageTitleRoutes } from "./page-title-routes.js";
import { PathLog } from "./path-log.js";
import { errorReply } from "./error-reply.js";
import { keepAnswersOwn } from "./own-answers.js";
import { registerFileRoutes } from "./file-routes.js";
import { registerHomeRoutes, type HomeRoutesOptions } from "./home-routes.js";
import { registerItemLookupRoutes } from "./item-lookup-routes.js";
import { registerItemRoutes } from "./item-routes.js";
import { createKeptCatalogs } from "./kept-catalogs.js";
import { createKeptIdMaps } from "./kept-id-maps.js";
import { createLookupRefresh } from "./lookup-refresh.js";
import { createNestChangeHub } from "./nest-change-hub.js";
import { registerNestEventRoutes } from "./nest-event-routes.js";
import { registerNestRoutes } from "./nest-routes.js";
import { registerCollectionSettingsRoutes } from "./collection-settings-routes.js";
import { registerPageDocumentRoutes } from "./page-document-routes.js";
import { registerPageFieldRoutes } from "./page-field-routes.js";
import { createPageQueue } from "./page-queue.js";
import { registerPageSaveRoutes } from "./page-save-routes.js";
import { createLoopbackGuard } from "./loopback-guard.js";
import { createMovePreviews } from "./move-previews.js";
import { registerMoveRoutes } from "./move-routes.js";
import { nestRootOf } from "./registered-nest.js";
import { requireSender } from "./request-sender.js";
import { requireRouteActions, type ListedRoute } from "./route-actions.js";
import { registerAppsRoutes } from "./apps-routes.js";
import { registerDevicesRoutes } from "./devices-routes.js";
import { registerSettingsRoutes } from "./settings-routes.js";
import { registerSignInRoutes } from "./sign-in-routes.js";
import { registerTransferRoutes } from "./transfer-routes.js";
import { registerTrashRoutes } from "./trash-routes.js";
import { registerUndoRoutes } from "./undo-routes.js";
import { registerUploadRoutes } from "./upload-routes.js";
import { registerWebAppRoutes } from "./web-app-routes.js";

export type CreateApiAppOptions = {
  homePath: string;
  /** Extra hostnames the owner trusts in `Host` and `Origin`, from `NIDO_TRUSTED_HOSTS`. */
  trustedHosts?: readonly string[];
  /** Where to look for the background monitor's status and service. Tests pass temp places. */
  monitor?: HomeRoutesOptions["monitor"];
  /** The copy this API runs from; tests pass another one. */
  apiCopy?: HomeRoutesOptions["apiCopy"];
  /** A built Web app to serve beside `/v1`, such as `apps/web/dist`. */
  webAppPath?: string;
  /** The Chats service's socket; the Home's by default. Tests pass their own. */
  chatsSocket?: string | null;
  /** Tests isolate sign-ins and the program key from the account running them. */
  accessFolder?: string;
  /** Tests can shorten the 30s interval between session checks for open responses. */
  checkSignInsEveryMs?: number;
  /** Lets tests check every registered method, including the ones Fastify adds. */
  onRoutes?: (routes: readonly ListedRoute[]) => void;
};

const NO_STATE_FOLDER =
  "Unable to start the API: no state folder for sign-ins. Set `HOME` on macOS or Linux, or `LOCALAPPDATA` on Windows.";

export async function createApiApp(options: CreateApiAppOptions): Promise<FastifyInstance> {
  await loadRegisteredNests(options.homePath);
  const accessFolder = options.accessFolder ?? accessStateFolder(options.homePath);
  if (!accessFolder) throw new Error(NO_STATE_FOLDER);
  const access = await openAccess(accessFolder);
  const connectedApps = openConnectedApps(accessFolder);
  const app = Fastify({ logger: false });
  requireRouteActions(app, options.onRoutes);
  app.addHook("onRequest", keepAnswersOwn);
  app.addHook("onRequest", createLoopbackGuard(options.trustedHosts));
  const endSignedOut = requireSender(app, access, options.checkSignInsEveryMs);
  app.addHook("onClose", () => access.saveUses().catch(() => undefined));
  app.setErrorHandler((error, _request, reply) => {
    const { status, body } = errorReply(error);
    return reply.code(status).send(body);
  });
  // Large JSON answers go gzipped to a browser that takes it; streams stay as they are.
  app.addHook("onSend", compressJsonAnswer);
  // One Page head cache for every listing; rebuildable, so dropped on close.
  const headCache = createPageHeadCache();
  app.addHook("onClose", async () => {
    headCache.clear();
  });
  // One change watcher per Nest someone streams; while it runs, ID maps are kept between requests.
  const hub = createNestChangeHub();
  stampChangePosition(app, () => hub.label());
  // Open streams would keep `app.close()` waiting, so end them first.
  app.addHook("preClose", async () => {
    hub.close();
  });
  // Share one path log across routes. Each Nest has its own count.
  // Use the same queue for all routes that write to item folders. See `nest-queue.ts`.
  const moves = new NestQueue((nestId) => nestRootOf(options.homePath, nestId));
  // Use the same queue so a read can finish even when paths keep changing.
  const counts = new PathLog({ queue: moves });
  const catalogs = createKeptCatalogs(hub, headCache, counts);
  const idMaps = createKeptIdMaps(hub, catalogs, counts);
  // A lookup by ID that misses an item its record says is there refreshes the catalog once.
  const refresh = createLookupRefresh();
  // Move previews live in memory only; a restart forgets them.
  const movePreviews = createMovePreviews();
  app.addHook("onClose", async () => {
    movePreviews.clear();
  });
  await registerSignInRoutes(app, access);
  await registerHomeRoutes(app, options);
  await registerNestRoutes(app, options);
  await registerContentRoutes(app, options);
  await registerItemRoutes(app, {
    homePath: options.homePath,
    headCache,
    idMaps,
    catalogs,
    counts,
  });
  await registerItemLookupRoutes(app, {
    homePath: options.homePath,
    headCache,
    idMaps,
    refresh,
    moves,
    counts,
    position: () => hub.position(),
  });
  await registerCatalogRoutes(app, { homePath: options.homePath, headCache, catalogs, counts });
  await registerNestEventRoutes(app, { homePath: options.homePath, hub });
  // Audio details for the files someone opens; rebuildable, so dropped on close.
  const audioDetailsCache = createAudioDetailsCache();
  app.addHook("onClose", async () => {
    audioDetailsCache.clear();
  });
  await registerFileRoutes(app, { homePath: options.homePath, audioDetailsCache, counts });
  await registerPageDocumentRoutes(app, { homePath: options.homePath, idMaps });
  await registerCollectionRoutes(app, { homePath: options.homePath, idMaps, counts });
  const pageQueue = createPageQueue();
  await registerPageFieldRoutes(app, { homePath: options.homePath, pageQueue, moves, counts });
  await registerCollectionSettingsRoutes(app, {
    homePath: options.homePath,
    idMaps,
    pageQueue,
    moves,
    counts,
  });
  await registerUploadRoutes(app, { homePath: options.homePath, moves, counts });
  await registerTrashRoutes(app, { homePath: options.homePath, idMaps, moves, counts });
  await registerUndoRoutes(app, { homePath: options.homePath, idMaps, moves, counts });
  await registerCreateRoutes(app, { homePath: options.homePath, idMaps, moves, counts });
  await registerPageTitleRoutes(app, { homePath: options.homePath, idMaps, moves, counts });
  await registerPageSaveRoutes(app, {
    homePath: options.homePath,
    headCache,
    idMaps,
    refresh,
    moves,
    pageQueue,
    counts,
  });
  await registerBlockMoveRoutes(app, { homePath: options.homePath, idMaps, moves, counts });
  // The Nests with a move or a finish running, one at a time each.
  const movingNests = new Set<string>();
  await registerMoveRoutes(app, {
    homePath: options.homePath,
    previews: movePreviews,
    movingNests,
    idMaps,
    moves,
    counts,
  });
  await registerTransferRoutes(app, {
    homePath: options.homePath,
    movingNests,
    idMaps,
    moves,
    counts,
  });
  await registerDevicesRoutes(app, access, endSignedOut);
  await registerAppsRoutes(app, connectedApps);
  await registerSettingsRoutes(app, {
    homePath: options.homePath,
    async applySettings({ status, values }) {
      // An invalid file returns defaults. Keep the last known inactivity limits.
      if (status === "invalid") return;
      try {
        await access.setUnusedLimit(unusedLimitDays(values["devices.signOutAfter"]));
        await connectedApps.setUnusedLimit(unusedLimitDays(values["connectedApps.removeAfter"]));
      } finally {
        await endSignedOut();
      }
    },
  });
  await registerChatsRoutes(app, {
    homePath: options.homePath,
    chats: createChatsServiceClient(options.chatsSocket ?? chatsServiceSocket(options.homePath)),
  });
  if (options.webAppPath !== undefined) await registerWebAppRoutes(app, options.webAppPath);
  return app;
}
