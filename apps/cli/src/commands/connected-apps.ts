import { accessStateFolder, openConnectedApps, requireHomePath, type Connection } from "@nido/core";
import { timeAgo } from "@nido/core/durations";
import { alignColumns } from "../ui/columns.js";
import { danger, secondary } from "../ui/style.js";

/** What `nido mcp <action>` can do. Without an action, an app talks to Nido. */
export const MCP_ACTIONS = ["list", "remove"] as const;

export type ConnectedAppsDeps = {
  env: NodeJS.ProcessEnv;
  now(): number;
  print(line: string): void;
  printError(line: string): void;
  setExitCode(code: number): void;
};

async function connectedApps(env: NodeJS.ProcessEnv) {
  const folder = accessStateFolder(await requireHomePath({ env }), { env });
  if (!folder) {
    throw new Error(
      "no state folder for connected apps. Set `HOME` on macOS or Linux, or `LOCALAPPDATA` on Windows.",
    );
  }
  return openConnectedApps(folder);
}

function fail(what: string, error: unknown, deps: ConnectedAppsDeps): void {
  const reason = error instanceof Error ? error.message : String(error);
  deps.printError(danger(reason.startsWith("Unable to") ? reason : `${what}: ${reason}`));
  deps.setExitCode(1);
}

function appCells({ name, word, rights, lastUsedAt }: Connection, now: number): string[] {
  return [
    name,
    word,
    rights.some((right) => right !== "read") ? "can make changes" : "read-only",
    lastUsedAt === null ? "not used yet" : `last used ${timeAgo(lastUsedAt, now).text}`,
  ];
}

export async function runListApps(deps: ConnectedAppsDeps): Promise<void> {
  try {
    const apps = await (await connectedApps(deps.env)).list();
    if (apps.length === 0) return deps.print("No connected apps yet.");
    for (const [name = "", word = "", access = "", used = ""] of alignColumns(
      apps.map((app) => appCells(app, deps.now())),
    )) {
      deps.print(`${name}  ${secondary(word)}  ${access}  ${secondary(used.trimEnd())}`);
    }
  } catch (error) {
    fail("Unable to list connected apps", error, deps);
  }
}

export async function runRemoveApp(word: string, deps: ConnectedAppsDeps): Promise<void> {
  const what = `Unable to remove \`${word}\``;
  try {
    const apps = await connectedApps(deps.env);
    const listed = (await apps.list()).find((app) => app.word === word);
    const removed = listed ? await apps.remove(listed.id, "terminal") : null;
    if (!removed) {
      throw new Error("no connected app has this name. Run `nido mcp list` to see all names.");
    }
    const later =
      removed.runsIn === "local"
        ? "It will be back in the list the next time you use it, with a read-only connection."
        : "You can connect it again later.";
    deps.print(`Removed ${removed.name}. ${later}`);
  } catch (error) {
    fail(what, error, deps);
  }
}
