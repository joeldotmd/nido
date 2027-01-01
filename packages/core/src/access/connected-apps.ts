import { z } from "zod";
import type { ActionFacts, FileRight } from "../actions/action.js";
import type { AppRequest, ConnectedApp } from "../content/content-contract.js";
import { LOOPBACK_HOSTNAMES } from "../setup/web-env.js";
import { createId } from "../utils/id.js";
import {
  accessFileStamp,
  findExposedPlace,
  readAccessFile,
  withAccessFileLock,
  type ExposedPlace,
} from "./access-file.js";
import {
  accessPlaces,
  ANY_ACCESS_BY_OTHERS,
  placeTrust,
  prepareAccessFolder,
} from "./access-places.js";
import { recordAccess, type AccessEvent } from "./access-record.js";
import { DEFAULT_UNUSED_LIMIT_MS, updateAccessState } from "./access-state.js";
import { lastSignInAddress } from "./access.js";
import { appName, freeWord } from "./app-name.js";
import {
  canMakeChanges,
  isWaiting,
  newRequest,
  requestStatus,
  SavedRequestSchema,
  wasJustDeclined,
} from "./app-requests.js";

const DAY_MS = 24 * 60 * 60_000;
const SAVE_USE_AFTER_MS = 60_000;

const RIGHTS = ["read", "create", "edit", "move", "delete"] as const satisfies FileRight[];

const ChangesFromSchema = z.enum(["settings", "terminal", "link", "app"]);
/** Records the source of a change-access decision. `link` means the `/allow/<code>` page. */
export type ChangesFrom = z.infer<typeof ChangesFromSchema>;

const ConnectionSchema = z.object({
  id: z.string(),
  name: z.string(),
  word: z.string(),
  runsIn: z.enum(["local", "signed-in"]),
  /** Everything `list_roots` shows. */
  folders: z.literal("all"),
  rights: z.array(z.enum(RIGHTS)),
  connectedAt: z.number(),
  lastUsedAt: z.number().nullable(),
  /** Null when no grant to make changes is recorded. */
  changesAllowed: z.object({ at: z.number(), from: ChangesFromSchema }).nullable().default(null),
  request: SavedRequestSchema.nullable().default(null),
});
/** One app's access to this Home, as saved on this computer. */
export type Connection = z.infer<typeof ConnectionSchema>;

const ConnectionsSchema = z.object({
  version: z.literal(1),
  unusedLimitMs: z.number().nullable(),
  apps: z.array(ConnectionSchema),
});
type Connections = z.infer<typeof ConnectionsSchema>;

const noConnections = (): Connections => ({
  version: 1,
  unusedLimitMs: DEFAULT_UNUSED_LIMIT_MS,
  apps: [],
});

/** The apps connected to one Home. The CLI, the API, and each `nido mcp` share one file. */
export type ConnectedApps = {
  /** Adds the app with read access on its first call, and again after it was removed. */
  useLocalApp(sentName: string): Promise<Connection>;
  /** Apps waiting for an answer come first, then the most recently used. */
  list(): Promise<Connection[]>;
  /** Reports a file or folder that prevents trusting the app list. */
  exposedPlace(): Promise<ExposedPlace | null>;
  /** Returns null if the app was already gone. */
  remove(id: string, from: "settings" | "terminal"): Promise<Connection | null>;
  setUnusedLimit(days: number | null): Promise<void>;
  /**
   * Check before each file-changing action, since access can be revoked during a session.
   * Actions requiring separate approval remain blocked. Read actions do not depend on this list.
   */
  mayChange(
    id: string,
    action: Pick<ActionFacts, "rights" | "asksPerson" | "personOnly">,
  ): Promise<boolean>;
  /**
   * Granting changes requires a person's approval. `app` records the user's answer in a local app
   * and rejects answers from apps that sign in elsewhere. It also answers an open request.
   */
  setChanges(id: string, allowed: boolean, from: ChangesFrom): Promise<Connection | null>;
  askForChanges(id: string, trustedHosts: readonly string[]): Promise<AskedForChanges>;
  requestFor(code: string): Promise<AppRequest>;
  /** An earlier answer stands. Returns what the app can do now. */
  answerRequest(code: string, allowed: boolean): Promise<AppRequest>;
};

export type AskedForChanges =
  | { status: "asked"; link: string }
  | { status: "allowed" }
  /** The app's request was denied within the past hour. */
  | { status: "declined" }
  /** No suitable signed-in browser address is available for the request link. */
  | { status: "no-address" }
  | { status: "not-connected" };

const lastActive = ({ lastUsedAt, connectedAt }: Connection) => lastUsedAt ?? connectedAt;

/** Settings gets a summary; rights and folders remain in Core. */
export function connectedAppForScreen(app: Connection, now: number = Date.now()): ConnectedApp {
  const { id, name, runsIn, connectedAt, lastUsedAt } = app;
  const changes = canMakeChanges(app) ? "allowed" : isWaiting(app, now) ? "asking" : "off";
  return { id, name, runsIn, connectedAt, lastUsedAt, changes };
}

const noRequest: AppRequest = { status: "expired", app: null };

export function openConnectedApps(
  folder: string,
  { now = Date.now }: { now?: () => number } = {},
): ConnectedApps {
  const { connections: path } = accessPlaces(folder);
  let kept: { stamp: string; saved: Connections } | null = null;
  let chosenLimit: { ms: number | null } | null = null;

  const usedWithin = (limitMs: number | null) => (app: Connection) =>
    limitMs === null || now() - lastActive(app) < limitMs;

  function dropUnused(
    saved: Connections,
    limitMs: number | null,
    record: (event: AccessEvent) => void,
  ): void {
    const used = saved.apps.filter(usedWithin(limitMs));
    for (const { name } of saved.apps.filter((app) => !used.includes(app))) {
      record({ event: "app-removed", app: name, from: "unused" });
    }
    saved.apps = used;
  }

  async function current(): Promise<Connections> {
    const stamp = await accessFileStamp(folder, path);
    if (kept?.stamp === stamp) return kept.saved;
    const { saved } = await readAccessFile(folder, path, ConnectionsSchema);
    kept = { stamp, saved: saved ?? noConnections() };
    return kept.saved;
  }

  async function update<T>(
    change: (saved: Connections, record: (event: AccessEvent) => void) => T,
  ): Promise<T> {
    if ((await placeTrust(folder, "folder", ANY_ACCESS_BY_OTHERS)) === "loosened") {
      // Fixing the folder permissions here would hide whether others could read the key or
      // change sign-ins.
      await updateAccessState(folder, () => undefined);
    }
    await prepareAccessFolder(folder);
    return withAccessFileLock(path, "connected apps", async (save) => {
      const { saved, problem } = await readAccessFile(folder, path, ConnectionsSchema);
      const connections = saved ?? noConnections();
      const events: AccessEvent[] = problem ? [{ event: "apps-removed", reason: problem }] : [];
      const record = (event: AccessEvent) => void events.push(event);
      dropUnused(connections, connections.unusedLimitMs, record);
      const result = change(connections, record);
      await save(connections);
      for (const event of events) await recordAccess(folder, event, now());
      return result;
    });
  }

  const listedIn = ({ apps, unusedLimitMs }: Connections) => apps.filter(usedWithin(unusedLimitMs));

  /** Edits the entry in place, so call it only inside `update`. */
  function allow(
    app: Connection,
    allowed: boolean,
    from: ChangesFrom,
    record: (event: AccessEvent) => void,
  ): void {
    // An app without a link asks in its own window. A no there blocks new requests for 1h.
    if (from === "app" && !allowed && !isWaiting(app, now())) app.request = newRequest(now());
    if (isWaiting(app, now()) && app.request) app.request.answer = { allowed, at: now() };
    else if (canMakeChanges(app) === allowed) return;
    app.rights = allowed ? [...RIGHTS] : ["read"];
    app.changesAllowed = allowed ? { at: now(), from } : null;
    record({ event: "app-rights-changed", app: app.name, rights: app.rights, from });
  }

  async function applyLimit(): Promise<void> {
    if (!chosenLimit) return;
    const { ms } = chosenLimit;
    if ((await current()).unusedLimitMs === ms) return;
    await update((saved, record) => {
      dropUnused(saved, ms, record);
      saved.unusedLimitMs = ms;
      record({ event: "app-removal-time-changed", days: ms === null ? null : ms / DAY_MS });
    });
  }

  return {
    async useLocalApp(sentName) {
      const { name, word } = appName(sentName);
      const isThisApp = (app: Connection) => app.runsIn === "local" && app.name === name;
      const saved = await current();
      const known = listedIn(saved).find(isThisApp);
      if (known && now() - lastActive(known) < SAVE_USE_AFTER_MS) return known;
      return update(({ apps }, record) => {
        const listed = apps.find(isThisApp);
        if (listed) {
          listed.lastUsedAt = now();
          return listed;
        }
        const added: Connection = {
          id: createId(),
          name,
          word: freeWord(
            word,
            apps.map((app) => app.word),
          ),
          runsIn: "local",
          folders: "all",
          rights: ["read"],
          connectedAt: now(),
          lastUsedAt: now(),
          changesAllowed: null,
          request: null,
        };
        apps.push(added);
        record({ event: "app-connected", app: name, rights: added.rights });
        return added;
      });
    },

    async list() {
      // The file can be new or replaced since the limit was chosen.
      await applyLimit();
      const asks = (app: Connection) => Number(isWaiting(app, now()));
      return listedIn(await current()).sort(
        (a, b) => asks(b) - asks(a) || lastActive(b) - lastActive(a),
      );
    },

    exposedPlace: () => findExposedPlace(folder, path),

    async remove(id, from) {
      if (!(await current()).apps.some((app) => app.id === id)) return null;
      return update((saved, record) => {
        const removed = saved.apps.find((app) => app.id === id);
        if (!removed) return null;
        saved.apps = saved.apps.filter((app) => app !== removed);
        record({ event: "app-removed", app: removed.name, from });
        return removed;
      });
    },

    async setUnusedLimit(days) {
      chosenLimit = { ms: days === null ? null : days * DAY_MS };
      await applyLimit();
    },

    async mayChange(id, { rights, asksPerson, personOnly }) {
      if (rights.length === 0 || asksPerson || personOnly) return false;
      const app = await current().then(
        (saved) => listedIn(saved).find((candidate) => candidate.id === id),
        () => undefined,
      );
      return app !== undefined && rights.every((right) => app.rights.includes(right));
    },

    async setChanges(id, allowed, from) {
      const listed = listedIn(await current()).find((app) => app.id === id);
      if (!listed) return null;
      if (from === "app" && listed.runsIn !== "local") {
        throw new Error("An app that signs in can't answer for the user.");
      }
      const declined = from === "app" && !allowed;
      if (canMakeChanges(listed) === allowed && !isWaiting(listed, now()) && !declined) {
        return listed;
      }
      return update(({ apps }, record) => {
        const app = apps.find((candidate) => candidate.id === id);
        if (!app) return null;
        allow(app, allowed, from, record);
        return app;
      });
    },

    async askForChanges(id, trustedHosts) {
      const outside = await lastSignInAddress(folder, trustedHosts);
      const here = outside ?? (await lastSignInAddress(folder, LOOPBACK_HOSTNAMES));
      // A localhost link is useless to an app on another computer.
      const addressFor = (app: Connection) => (app.runsIn === "local" ? here : outside);
      const answerFor = (app: Connection | undefined): AskedForChanges | null => {
        if (!app) return { status: "not-connected" };
        if (canMakeChanges(app)) return { status: "allowed" };
        if (wasJustDeclined(app.request, now())) return { status: "declined" };
        if (addressFor(app) === null) return { status: "no-address" };
        if (!app.request || !isWaiting(app, now())) return null;
        return { status: "asked", link: `${addressFor(app)}/allow/${app.request.code}` };
      };
      const isThisApp = (app: Connection) => app.id === id;
      const known = answerFor(listedIn(await current()).find(isThisApp));
      if (known) return known;
      return update(({ apps }, record) => {
        const app = apps.find(isThisApp);
        // Another session of this app may have asked first.
        const first = answerFor(app);
        if (first) return first;
        if (!app) return { status: "not-connected" };
        app.request = newRequest(now());
        record({ event: "app-asked-for-changes", app: app.name });
        return { status: "asked", link: `${addressFor(app)}/allow/${app.request.code}` };
      });
    },

    async requestFor(code) {
      const app = listedIn(await current()).find(({ request }) => request?.code === code);
      return app ? requestStatus(app, now()) : noRequest;
    },

    async answerRequest(code, allowed) {
      if (!listedIn(await current()).some(({ request }) => request?.code === code)) {
        return noRequest;
      }
      return update(({ apps }, record) => {
        const app = apps.find(({ request }) => request?.code === code);
        if (!app) return noRequest;
        if (requestStatus(app, now()).status === "waiting") allow(app, allowed, "link", record);
        return requestStatus(app, now());
      });
    },
  };
}
