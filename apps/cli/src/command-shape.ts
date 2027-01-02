import { MCP_ACTIONS } from "./commands/connected-apps.js";
import { DAEMON_ACTIONS } from "./commands/daemon-status.js";
import { NEST_ACTIONS } from "./commands/nests.js";
import { SETTINGS_ACTION_NAMES } from "./commands/settings.js";
import { TRASH_ACTIONS } from "./commands/trash.js";
import { LOOK_BACK_ACTIONS } from "./commands/versions-look-back.js";
import { VERSIONS_ACTIONS } from "./commands/versions.js";
import { WEB_SERVICE_ACTIONS, type WebServiceAction } from "./commands/web-service.js";

// What each command is, by `.agents/rules/cli-commands.md`. `command-shape.test.ts` checks the
// real command table against these lists. Any command in neither list is a content command.

/** Each area of Nido and its actions: `nido <area> <action>`. */
export const AREAS: Readonly<
  Record<"home" | "nest" | "settings" | "catalog" | "trash" | "versions", readonly string[]>
> = {
  home: ["use"],
  nest: NEST_ACTIONS,
  settings: SETTINGS_ACTION_NAMES,
  catalog: ["refresh"],
  trash: TRASH_ACTIONS,
  versions: [...LOOK_BACK_ACTIONS, ...VERSIONS_ACTIONS],
};

/** Each service Nido runs and the actions that manage it. Its name alone starts it. */
export type WebAction = WebServiceAction | "pair";
export const WEB_ACTIONS: readonly WebAction[] = [...WEB_SERVICE_ACTIONS, "pair"];

export const SERVICES: Readonly<Record<"web" | "daemon" | "mcp", readonly string[]>> = {
  web: WEB_ACTIONS,
  daemon: DAEMON_ACTIONS,
  mcp: MCP_ACTIONS,
};

/** Every action word in use. A new one is added here, where a reviewer sees it. */
export const ACTION_WORDS: readonly string[] = [
  "use",
  "adopt",
  "unregister",
  "list",
  "get",
  "set",
  "unset",
  "validate",
  "path",
  "schema",
  "refresh",
  "add",
  "restore",
  "empty",
  "install",
  "status",
  "stop",
  "restart",
  "uninstall",
  "pair",
  "show",
  "diff",
  "on",
  "off",
  "remove",
];

export type AreaOrService = keyof typeof AREAS | keyof typeof SERVICES;

/**
 * The one line that refuses a wrong action of an area or a service, listing its actions.
 * `typed` is the name as typed, such as the alias `monitor`.
 */
export function wrongActionMessage(name: AreaOrService, typed: string, action: string): string {
  const actions: Readonly<Record<AreaOrService, readonly string[]>> = { ...AREAS, ...SERVICES };
  const quoted = actions[name].map((known) => `\`${known}\``);
  // This line's wording has no comma before "or".
  const choices =
    quoted.length > 1 ? `${quoted.slice(0, -1).join(", ")} or ${quoted.at(-1)}` : quoted[0];
  const refusal = `Unable to run \`nido ${typed} ${action}\`: this action does not exist.`;
  return choices === undefined ? refusal : `${refusal} Use ${choices}.`;
}

/**
 * Each renamed command's old name and its new one. An old name is refused like any unknown
 * command, with its new name as the suggestion.
 */
export const OLD_NAMES: ReadonlyMap<string, string> = new Map([
  ["adopt", "nest adopt"],
  ["unregister", "nest unregister"],
  ["daemon run", "daemon"],
  ["monitor run", "monitor"],
]);
