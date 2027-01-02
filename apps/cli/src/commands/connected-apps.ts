import {
  accessStateFolder,
  canMakeChanges,
  isWaiting,
  openConnectedApps,
  requireHomePath,
  type ConnectedApps,
  type Connection,
} from "@nido/core";
import { timeAgo } from "@nido/core/durations";
import { alignColumns } from "../ui/columns.js";
import { formatDisplayPath, formatShellPath } from "../ui/setup-format.js";
import { danger, secondary } from "../ui/style.js";

/** What `nido mcp <action>` can do. Without an action, an app talks to Nido. */
export const MCP_ACTIONS = ["list", "set", "remove"] as const;

export type ConnectedAppsDeps = {
  env: NodeJS.ProcessEnv;
  interactive: boolean;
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

const NOT_LISTED = "no connected app has this name. Run `nido mcp list` to see all names.";

function appCells(app: Connection, now: number): string[] {
  const { name, word, lastUsedAt } = app;
  return [
    name,
    word,
    canMakeChanges(app) ? "can make changes" : "read-only",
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
    for (const app of apps.filter((listed) => isWaiting(listed, deps.now()))) {
      deps.print(
        `${app.name} requested access to make changes. Run \`nido mcp set ${app.word} write\` to allow this.`,
      );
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
      throw new Error(NOT_LISTED);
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

/** Report unsafe permissions first; an untrusted list would make the app look absent. */
async function requireOwnList(apps: ConnectedApps): Promise<void> {
  const exposed = await apps.exposedPlace();
  if (!exposed) return;
  const path = formatDisplayPath(exposed.path);
  if (!exposed.mode) {
    throw new Error(
      `\`${path}\` belongs to another account or is a symbolic link. Make your account its owner, then try again.\nIf it's a symbolic link, replace it with the ${exposed.kind} it points to.`,
    );
  }
  throw new Error(
    `other accounts can change \`${path}\`. Run \`chmod ${exposed.mode} ${formatShellPath(exposed.path)}\` to limit it to your account, then try again.`,
  );
}

/** Granting write access in a noninteractive terminal requires `--yes`. */
export async function runSetApp(
  word: string,
  choice: string,
  { yes }: { yes: boolean },
  deps: ConnectedAppsDeps,
): Promise<void> {
  try {
    if (choice !== "read" && choice !== "write") {
      throw new Error(`\`${choice}\` isn't a valid choice. Use \`read\` or \`write\`.`);
    }
    const allowed = choice === "write";
    const apps = await connectedApps(deps.env);
    await requireOwnList(apps);
    const listed = (await apps.list()).find((app) => app.word === word);
    if (!listed) throw new Error(NOT_LISTED);
    if (allowed && !canMakeChanges(listed) && !deps.interactive && !yes) {
      throw new Error(
        `a human must confirm this first. Ask the user whether ${listed.name} may create, edit, move, and rename files in their Nests and repositories. If they say yes, run \`nido mcp set ${word} write --yes\`.`,
      );
    }
    const app = await apps.setChanges(listed.id, allowed, "terminal");
    if (!app) throw new Error(NOT_LISTED);
    if (!allowed) return deps.print(`${app.name}'s connection is now read-only.`);
    deps.print(`${app.name} can now make changes in your Nests and repositories.`);
    deps.print(
      `Run \`nido mcp set ${word} read\` to make ${app.name}'s connection read-only again.`,
    );
  } catch (error) {
    fail(`Unable to change access for \`${word}\``, error, deps);
  }
}
