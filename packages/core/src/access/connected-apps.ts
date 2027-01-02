import { z } from "zod";
import type { FileRight } from "../actions/action.js";
import type { ConnectedApp } from "../content/content-contract.js";
import { createId } from "../utils/id.js";
import { accessFileStamp, readAccessFile, withAccessFileLock } from "./access-file.js";
import {
  accessPlaces,
  ANY_ACCESS_BY_OTHERS,
  placeTrust,
  prepareAccessFolder,
} from "./access-places.js";
import { recordAccess, type AccessEvent } from "./access-record.js";
import { DEFAULT_UNUSED_LIMIT_MS, updateAccessState } from "./access-state.js";
import { appName, freeWord } from "./app-name.js";

const DAY_MS = 24 * 60 * 60_000;
const SAVE_USE_AFTER_MS = 60_000;

const RIGHTS = ["read", "create", "edit", "move", "delete"] as const satisfies FileRight[];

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
  /** The most recently used app comes first. */
  list(): Promise<Connection[]>;
  /** Returns null if the app was already gone. */
  remove(id: string, from: "settings" | "terminal"): Promise<Connection | null>;
  setUnusedLimit(days: number | null): Promise<void>;
};

const lastActive = ({ lastUsedAt, connectedAt }: Connection) => lastUsedAt ?? connectedAt;

/** What Settings shows about an app. Its rights and folders stay in Core. */
export function connectedAppForScreen({
  id,
  name,
  runsIn,
  connectedAt,
  lastUsedAt,
}: Connection): ConnectedApp {
  return { id, name, runsIn, connectedAt, lastUsedAt };
}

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
      const known = saved.apps.filter(usedWithin(saved.unusedLimitMs)).find(isThisApp);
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
        };
        apps.push(added);
        record({ event: "app-connected", app: name, rights: added.rights });
        return added;
      });
    },

    async list() {
      // The file can be new or replaced since the limit was chosen.
      await applyLimit();
      const { apps, unusedLimitMs } = await current();
      return apps.filter(usedWithin(unusedLimitMs)).sort((a, b) => lastActive(b) - lastActive(a));
    },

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
  };
}
