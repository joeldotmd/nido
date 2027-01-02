import type { ActionName } from "@nido/core/actions";

/** These commands print help when run alone. */
export const COMMAND_GROUPS: readonly string[] = ["settings", "create", "trash", "versions"];

export const COMMAND_ALIASES: Readonly<Record<string, string>> = {
  monitor: "daemon",
  "create directory": "create folder",
};

const SETTINGS_CHANGES = [
  "settings set own",
  "settings set home",
  "settings set computer",
] as const;

/**
 * Options can add actions. For example, `move --replace` sends the existing item to the
 * trash if the name is taken, and `read --id` looks up the item before reading it.
 */
export const COMMAND_ACTIONS: Readonly<Record<string, ActionName | readonly ActionName[]>> = {
  setup: "setup",
  "home use": "home use",
  "nest adopt": "nest adopt",
  "nest unregister": "nest unregister",
  list: "list",
  tree: "tree",
  projects: "projects",
  pages: "pages",
  find: ["find", "search text"],
  inspect: "inspect",
  fields: "fields",
  items: "items",
  read: ["read", "item", "trash show"],
  assess: "assess",
  "catalog refresh": "catalog refresh",
  links: "links",
  history: "history",
  identify: "identify",
  daemon: "daemon",
  "daemon install": "daemon install",
  "daemon status": "daemon status",
  "daemon stop": "daemon stop",
  "daemon restart": "daemon restart",
  "daemon uninstall": "daemon uninstall",
  mcp: "mcp",
  "mcp list": "mcp list",
  "mcp remove": "mcp remove",
  "mcp set": "mcp set",
  web: "web",
  "web install": "web install",
  "web status": "web status",
  "web stop": "web stop",
  "web restart": "web restart",
  "web uninstall": "web uninstall",
  "web pair": "web pair",
  "settings list": "settings list",
  "settings get": "settings get",
  "settings set": SETTINGS_CHANGES,
  "settings unset": SETTINGS_CHANGES,
  "settings validate": "settings validate",
  "settings path": "settings path",
  "settings schema": "settings schema",
  // When `--in` names a Markdown file, the parent needs a folder for the new child.
  "create page": ["create page", "page from file"],
  "create project": "create project",
  "create folder": "create folder",
  "create markdown": "create markdown",
  "create file": "create file",
  // Use a folder path for a Collection field or a file path for a page's own field.
  "create field": ["fields change", "collection change"],
  "create view": "collection change",
  set: "set",
  unset: "unset",
  convert: "convert",
  copy: ["copy", "trash add"],
  move: ["move", "move preview", "trash add"],
  // For fields and views, `rename` and `delete` edit the page or Collection.
  rename: ["rename", "fields change", "collection change"],
  recover: ["recover list", "recover", "undo recover"],
  undo: "undo",
  "trash add": "trash add",
  "trash list": "trash list",
  "trash restore": ["trash restore", "trash add"],
  "trash empty": "trash empty",
  "versions list": "versions list",
  "versions show": "versions show",
  "versions diff": "versions diff",
  "versions on": "versions on",
  "versions off": "versions off",
  "versions status": "versions status",
  delete: ["delete", "trash delete", "delete preview", "fields change", "collection change"],
};
