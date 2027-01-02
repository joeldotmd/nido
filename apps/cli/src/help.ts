import { settingsUsage } from "./commands/settings.js";
import { CREATE_KIND_ALIASES, CREATE_KINDS } from "./create-kinds.js";
import { listOf } from "./usage-error.js";
import { command, heading, secondary } from "./ui/style.js";

const CREATE_SEMANTIC_HELP = [
  "  page <name>            Create a Nido page",
  "    --in <path>          Create it inside an existing page or folder",
  "  project <name>         Create a Nido Project",
  "    --template <type>    Project template: general, software, research, lightweight",
  "    --in <path>          Create it inside an existing folder",
  "  field <path> <name> <type> [...choices]",
  "                         Create a field on a page or in a Collection",
  "  view <path> <name> <layout>",
  "                         Create a view of the Collection at a folder's path",
].join("\n");

const CREATE_FILESYSTEM_HELP = [
  "  folder, directory <path>  Create a folder",
  "  markdown <path>           Create standalone Markdown (.md added when omitted)",
  "  file <path>               Create an empty ordinary file",
].join("\n");

const TOP_LEVEL_COMMANDS = [
  ["setup", "Set up your Nido workspace"],
  ["home use <path>", "Choose which Nido Home this account uses"],
  ["nest adopt [folder]", "Make an existing folder a Nest"],
  ["nest unregister <name>", "Take a Nest off your Home's list"],
  null,
  ["list [path]", "List content"],
  ["tree [path]", "Show content hierarchy"],
  ["projects", "List the current Nest's Projects"],
  ["pages", "List the current Nest's pages by folder"],
  ["find [name]", "Find by name or pattern, or search for text in files"],
  ["inspect [path]", "Inspect content details"],
  ["read <path>", "Read content"],
  ["read --id <id>", "Read the item with this ID"],
  ["assess [path]", "Check Nido compatibility"],
  ["catalog refresh", "Refresh the catalog with changes made in your Nests outside Nido's apps"],
  ["links --broken", "List the current Nest's broken links"],
  ["history [path]", "Show content history"],
  ["identify <path>", "Give an item a stable ID"],
  ["fields <path>", "Show a page's fields"],
  ["items <path>", "List a Collection's items"],
  ["daemon, monitor", "Start Nido's background monitor"],
  ["web", "Run the API and the Web app here, until Ctrl+C"],
  ["mcp", "Allow connected apps to use your files"],
  ["settings <action> [...args]", "View and change Nido settings"],
  null,
  ["create <kind> [...args]", "Create content"],
  ["set <path> <field> <value>", "Set a page's field"],
  ["unset <path> <field>", "Clear a page's field"],
  ["convert <target> <type>", "Convert existing content"],
  ["copy <source> <target>", "Copy content safely"],
  ["move <source> <target>", "Move content safely"],
  ["rename <page> <title>", "Change a page title and rename its folder if needed"],
  ["rename <kind> [...args]", "Rename a field or a view"],
  ["recover [id]", "Finish an interrupted move, copy or undo"],
  ["undo <id>", "Undo a change by its ID"],
  ["trash <action> [path]", "Manage the current Nest's trash"],
  ["versions <action>", "See saved versions, or turn the current Nest's version history on or off"],
  ["delete <path>", "Delete an item permanently"],
  ["delete <kind> <path> <name>", "Delete a field or a view"],
  null,
  ["<command> --help", "Print help for a command"],
] as const;

/**
 * Every command's name as `nido --help` lists it, without its arguments, plus each `create`
 * kind, for suggesting the command a mistyped one meant.
 */
export const COMMAND_NAMES: readonly string[] = [
  ...new Set(
    TOP_LEVEL_COMMANDS.flatMap((row) => {
      const name = row?.[0]
        .split(" ")
        .filter((word) => !/^[<[-]/.test(word))
        .join(" ");
      // A row can list several names, such as `daemon, monitor`; each one is a command.
      return name ? name.split(", ") : [];
    }),
  ),
  ...[...CREATE_KINDS, ...Object.keys(CREATE_KIND_ALIASES)].map((kind) => `create ${kind}`),
];

const COLOR_OUTPUT_HELP = ["--color <when>", "Color: auto, always, never"] as const;
const ICON_OUTPUT_HELP = ["--icons <mode>", "Icon mode: auto, unicode, ascii, none"] as const;

const COMMAND_HELP: Record<
  string,
  {
    description: string;
    usage: string;
    arguments?: Array<[name: string, description: string]>;
  }
> = {
  setup: {
    description: "Set up your Nido workspace.",
    usage: "nido setup [...flags]",
  },
  home: {
    description: "Choose which Nido Home this account uses.",
    usage: "nido home use <path>",
    arguments: [["<path>", "An existing Nido Home"]],
  },
  nest: {
    // Each action's own description, in the order of the usage lines.
    description: [
      "Make an existing folder a Nest: write its nest.json, create a missing inbox/ and archive/, and add it to your Home's list. Moves, renames and deletes nothing.",
      "Take a Nest off your Home's list. Deletes nothing: the folder, its nest.json and its .nido stay.",
    ].join("\n"),
    usage: ["nido nest adopt [folder] [...flags]", "nido nest unregister <name> [--dry-run]"].join(
      "\n",
    ),
    arguments: [
      ["<action>", "adopt or unregister"],
      ["[folder]", "For adopt: a folder in your Home's nests folder (default: current directory)"],
      ["<name>", "For unregister: the Nest to take off the list"],
    ],
  },
  inspect: {
    description: "Inspect details for a content node.",
    usage: "nido inspect [path] [...flags]",
    arguments: [["[path]", "Content path (default: current directory)"]],
  },
  read: {
    description: "Read content through Nido's normalized content model.",
    usage: ["nido read <path> [...flags]", "nido read --id <id> [...flags]"].join("\n"),
    arguments: [["<path>", "Content path to read"]],
  },
  list: {
    description: "List immediate content children.",
    usage: "nido list [path] [...flags]",
    arguments: [["[path]", "Content path (default: current directory)"]],
  },
  tree: {
    description: "Show a bounded content hierarchy.",
    usage: "nido tree [path] [...flags]",
    arguments: [["[path]", "Content path (default: current directory)"]],
  },
  projects: {
    description: "List the current Nest's Projects.",
    usage: "nido projects [...flags]",
  },
  pages: {
    description: "List the current Nest's pages, grouped by the folders above them.",
    usage: "nido pages [...flags]",
  },
  find: {
    description:
      "Find items by name or pattern, or search for text in files across the current Nest or folder.",
    usage: "nido find [name] [...flags]",
    arguments: [
      [
        "[name]",
        "Text to look for in names, ignoring case and accents, or a pattern such as `*.md`",
      ],
    ],
  },
  create: {
    description: "Create a Nido object or filesystem entry.",
    usage: "nido create <kind> [...flags] [...args]",
    arguments: [
      ["<kind>", `What to create: ${listOf([...CREATE_KINDS], "disjunction")}`],
      ["[...args]", "Arguments for that kind"],
    ],
  },
  "create page": {
    description: "Create a Nido page.",
    usage: "nido create page <name> [...flags]",
    arguments: [
      [
        "<name>",
        'The page title gives the folder its name. To use an existing folder, include its path, as in `"docs/Trip plan"`.',
      ],
    ],
  },
  "create project": {
    description: "Create a semantic Nido Project.",
    usage: "nido create project <name> [...flags]",
    arguments: [["<name>", "Project name or target path"]],
  },
  "create field": {
    description:
      "Use a folder path to add a field to a Collection or a file path to add a field to one page.",
    usage: "nido create field <path> <name> <type> [...choices] [...flags]",
    arguments: [
      ["<path>", "Collection's folder, or a page's file, in the current Nest"],
      ["<name>", "Field name"],
      [
        "<type>",
        "text, number, checkbox, date, date-time, date-range, single-choice, multi-choice, status, url, email, or phone",
      ],
      ["[...choices]", "For a choice field: its choices. For a status: the ones in To do"],
    ],
  },
  "create view": {
    description: "Create a view of a Collection. A page with pages inside it becomes a Collection.",
    usage: "nido create view <path> <name> <layout> [...flags]",
    arguments: [
      ["<path>", "Collection's folder, or a page folder with pages inside it"],
      ["<name>", "View name. If the name is taken, (2) is added."],
      ["<layout>", "list, table, board, calendar, timeline, or gallery"],
    ],
  },
  "create folder": {
    description: "Create a folder.",
    usage: "nido create folder <path> [...flags]",
    arguments: [["<path>", "Target path"]],
  },
  "create markdown": {
    description: "Create standalone Markdown.",
    usage: "nido create markdown <path> [...flags]",
    arguments: [["<path>", "Target path (.md is added when omitted)"]],
  },
  "create file": {
    description: "Create an empty ordinary file.",
    usage: "nido create file <path> [...flags]",
    arguments: [["<path>", "Target path"]],
  },
  convert: {
    description: "Convert existing content to another Nido type.",
    usage: "nido convert <target> <type> [...flags]",
    arguments: [
      ["<target>", "Existing content path"],
      ["<type>", "Target Nido type (page or project)"],
    ],
  },
  assess: {
    description: "Assess Nido compatibility and required changes.",
    usage: "nido assess [path] [...flags]",
    arguments: [["[path]", "Content path (default: current directory)"]],
  },
  catalog: {
    description: "Refresh the catalog with changes made in your Nests outside Nido's apps.",
    usage: "nido catalog refresh [--all | --nest <name>]",
  },
  history: {
    description: "Show recent content history.",
    usage: "nido history [path] [--limit <n>]",
    arguments: [["[path]", "Optional content path to filter"]],
  },
  identify: {
    description: "Give an item a stable ID.",
    usage: "nido identify <path>",
    arguments: [["<path>", "Item inside the current Nest"]],
  },
  fields: {
    description: "Show a page's fields, with their values and types.",
    usage: "nido fields <path>",
    arguments: [["<path>", "Page inside the current Nest"]],
  },
  items: {
    description: "List Collection items using the selected view's filters, sorting, and grouping.",
    usage: "nido items <path> [--view <name>]",
    arguments: [["<path>", "Collection, or a page with pages inside, in the current Nest"]],
  },
  set: {
    description: "Set a page's field, as its type and choices allow.",
    usage: "nido set <path> <field> <value>...",
    arguments: [
      ["<path>", "Page inside the current Nest"],
      ["<field>", "Field name"],
      ["<value>", "New value; one per choice for a multi choice field"],
    ],
  },
  unset: {
    description: "Clear a page's field.",
    usage: "nido unset <path> <field>",
    arguments: [
      ["<path>", "Page inside the current Nest"],
      ["<field>", "Field name"],
    ],
  },
  daemon: {
    description: "Start Nido's background monitor (the daemon).",
    usage: [
      "nido daemon",
      "nido daemon <install|status|stop|restart|uninstall>",
      "nido monitor",
      "nido monitor <install|status|stop|restart|uninstall>",
    ].join("\n"),
    arguments: [["<action>", "Background monitor action"]],
  },
  web: {
    description:
      "Run the API and the Web app here, until Ctrl+C (in a checkout: a dev build, with this copy's background monitor).",
    usage: [
      "nido web [--port <n>]",
      "nido web <install|status|stop|restart|uninstall>",
      "nido web pair [--port <n>]",
    ].join("\n"),
    arguments: [["<action>", "Web app action"]],
  },
  mcp: {
    description: "Allow apps on this computer to read your files.",
    usage: [
      "nido mcp",
      "nido mcp list",
      "nido mcp set <app> <read|write> [--yes]",
      "nido mcp remove <app>",
    ].join("\n"),
    arguments: [
      ["list", "Show connected apps and what they can do"],
      ["set", "Choose what an app can do"],
      ["remove", "Take an app off the list until it connects again"],
      ["<app>", "The name shown by `nido mcp list`, such as `chatgpt`"],
      [
        "<read|write>",
        "`read` lets the app search and read your Nests and repositories. `write` also lets it create and edit files.",
      ],
    ],
  },
  settings: {
    description: "View and change Nido settings.",
    usage: settingsUsage(),
    arguments: [
      ["<action>", "Settings action"],
      ["[...args]", "A setting key, and for set, its value"],
    ],
  },
  copy: {
    description:
      "Copy content safely through a reviewed transfer plan. The copy's links are updated to keep working.",
    usage: "nido copy <source> <target> [...flags]",
    arguments: [
      ["<source>", "Source file or directory"],
      ["<target>", "Exact destination path inside the current Nido Nest"],
    ],
  },
  move: {
    description: "Move a file or folder.",
    usage: "nido move <source> <target> [...flags]",
    arguments: [
      ["<source>", "Source file or directory"],
      ["<target>", "Exact destination path inside the current Nido Nest"],
    ],
  },
  links: {
    description: "Check the links in the current Nest's Markdown.",
    usage: "nido links --broken [--nest <name>]",
  },
  recover: {
    description:
      "Finish an interrupted move, copy or undo, or list the current Nest's unfinished transfers and undos.",
    usage: "nido recover [id] [...flags]",
    arguments: [["[id]", "Transfer or undo ID (default: list the unfinished transfers and undos)"]],
  },
  rename: {
    description:
      "Change a page title and rename its folder if needed, or rename a field or a view. For a standalone Markdown file, use `nido move`. If renaming a field changes Collection items, run the command again with `--yes` to confirm.",
    usage: [
      "nido rename <page> <title> [...flags]",
      "nido rename <kind> <path> <name> <to> [...flags]",
    ].join("\n"),
    arguments: [
      ["<page>", "Path to the page's folder"],
      ["<title>", "New title. Put it in quotes if it contains spaces."],
      ["<kind>", "field or view"],
      ["<path>", "Collection's folder, or a page's file for its own field"],
      ["<name>", "Current field or view name"],
      ["<to>", "Its new name"],
    ],
  },
  undo: {
    description:
      "Undo a move, rename, copy, move to trash, or restore. To redo the change, run the command Nido prints after the undo.",
    usage: "nido undo <id> [...flags]",
    arguments: [["<id>", "Change ID from the undo or redo command Nido printed"]],
  },
  delete: {
    description:
      "Delete an item permanently, or a field or a view. If deleting a field changes Collection items, run the command again with `--yes` to confirm.",
    usage: [
      "nido delete <path> [...flags]",
      "nido delete --trashed <path> [...flags]",
      "nido delete <kind> <path> <name> [...flags]",
    ].join("\n"),
    arguments: [
      ["<kind>", "field or view"],
      ["<name>", "Field or view name"],
    ],
  },
  trash: {
    description: "Manage the current Nest's trash.",
    usage: [
      "nido trash add <path> [...flags]",
      "nido trash list [...flags]",
      "nido trash restore <path> [...flags]",
      "nido trash empty [...flags]",
    ].join("\n"),
    arguments: [
      ["<action>", "add, list, restore, or empty"],
      ["empty", "Delete all items in the trash permanently"],
      ["[path]", "For add: the item to move to trash. For restore: where the item was"],
    ],
  },
  versions: {
    description: "See saved versions, or turn the current Nest's version history on or off.",
    usage: [
      "nido versions list [path] [...flags]",
      "nido versions show <version> [path] [...flags]",
      "nido versions diff <version> [path] [...flags]",
      "nido versions on [...flags]",
      "nido versions off [...flags]",
      "nido versions status [...flags]",
    ].join("\n"),
    arguments: [
      ["list", "List the versions of the Nest, or of the item at a path"],
      ["show", "Show a version and its changed files, or a file as it was in that version"],
      ["diff", "Compare a version's files, or one file, with the current files"],
      ["on", "Start saving versions of the Nest's files"],
      ["off", "Stop saving versions"],
      ["status", "Show whether all changes are saved"],
      ["<version>", "The version's ID, or at least the first 4 characters of it"],
      ["[path]", "Item inside the current Nest. It can be one that was moved or deleted"],
    ],
  },
};

/** The commands with their own help page, such as `settings` or `create page`. */
export const HELP_PAGES: readonly string[] = Object.keys(COMMAND_HELP);

type HelpSection = {
  title?: string;
  body: string;
};

function styleSignature(signature: string): string {
  if (signature === "<command> --help") {
    return `${secondary("<command>")} ${command("--help")}`;
  }
  // A row can give one command two names, as in `daemon, monitor`. Both are commands.
  const match = signature.match(/^((?:\S+, )*\S+)(.*)$/);
  if (!match) return signature;
  const names = match[1]!.split(", ").map((name) => command(name));
  const rest = match[2] ?? "";
  return `${names.join(", ")}${rest ? secondary(rest) : ""}`;
}

function formatRows(rows: ReadonlyArray<readonly [string, string] | null>): string {
  const width = Math.max(...rows.flatMap((row) => (row ? [row[0].length] : [])));
  return rows
    .map((row) => {
      if (!row) return "";
      const [name, description] = row;
      const padding = " ".repeat(width - name.length);
      return `  ${styleSignature(name)}${padding}  ${description}`;
    })
    .join("\n");
}

function formatArgumentRows(arguments_: Array<[name: string, description: string]>): string {
  const width = Math.max(...arguments_.map(([name]) => name.length));
  return arguments_
    .map(
      ([name, description]) =>
        `  ${secondary(name)}${" ".repeat(width - name.length)}  ${description}`,
    )
    .join("\n");
}

function formatOutputRows(): string {
  const rows: Array<readonly [string, string]> = [ICON_OUTPUT_HELP, COLOR_OUTPUT_HELP];
  const width = Math.max(...rows.map(([name]) => name.length));
  return rows
    .map(([name, description]) => `  ${name}${" ".repeat(width - name.length)}  ${description}`)
    .join("\n");
}

function stylePlainHelpBody(body: string): string {
  return body
    .split("\n")
    .map((line) =>
      line.replace(/\bnido\b|--?[a-z][\w-]*|\[[^\]]+\]|<[^>]+>/gi, (token) =>
        token === "nido" || token.startsWith("-") ? command(token) : secondary(token),
      ),
    )
    .join("\n");
}

/** cac's help sections, reworded and styled for `nido --help` and each command's `--help`. */
export function renderHelp(
  sections: HelpSection[],
  matchedCommandName: string | undefined,
  version: string,
): HelpSection[] {
  // A copy, so cac's own sections stay as they are.
  const rendered = sections.map((section) => ({ ...section }));

  const help = COMMAND_HELP[matchedCommandName ?? ""];
  const intro = rendered[0];
  if (intro) {
    intro.body = help
      ? help.description
      : `${heading("Nido")} — Human & AI Shared Workspace ${secondary(`(${version})`)}`;
  }

  const usageSection = rendered.find((section) => section.title === "Usage");
  if (usageSection) {
    usageSection.body = (help?.usage ?? "nido <command> [...flags] [...args]")
      .split("\n")
      .map((line) => `  ${line}`)
      .join("\n");
  }

  if (help?.arguments?.length) {
    const usageIndex = rendered.findIndex((section) => section.title === "Usage");
    rendered.splice(usageIndex + 1, 0, {
      title: "Arguments",
      body: formatArgumentRows(help.arguments),
    });
  }

  if (matchedCommandName === "create") {
    const usageIndex = rendered.findIndex((section) => section.title === "Usage");
    const argumentsOffset = help?.arguments?.length ? 1 : 0;
    rendered.splice(
      usageIndex + 1 + argumentsOffset,
      0,
      { title: "Semantic objects", body: CREATE_SEMANTIC_HELP },
      { title: "Filesystem", body: CREATE_FILESYSTEM_HELP },
    );
  } else if (!matchedCommandName) {
    const commandsSection = rendered.find((section) => section.title === "Commands");
    if (commandsSection) {
      commandsSection.body = formatRows(TOP_LEVEL_COMMANDS);
    }

    const moreInfoSection = rendered.find((section) =>
      section.title?.startsWith("For more info, run any command"),
    );
    if (moreInfoSection) {
      rendered.splice(rendered.indexOf(moreInfoSection), 1);
    }
  }

  const optionsSection = rendered.find((section) => section.title === "Options");
  if (optionsSection) {
    optionsSection.title = "Flags";
    optionsSection.body = optionsSection.body
      .split("\n")
      .filter((line) => {
        const trimmed = line.trimStart();
        return !trimmed.startsWith("--icons ") && !trimmed.startsWith("--color ");
      })
      .join("\n");

    if (!matchedCommandName) {
      const flagsIndex = rendered.indexOf(optionsSection);
      rendered.splice(flagsIndex + 1, 0, {
        title: "Output",
        body: formatOutputRows(),
      });
    }
  }

  return rendered.map((section) => {
    const body =
      section.title === "Examples"
        ? section.body
            .split("\n")
            .map((line) => (line ? `  ${line}` : line))
            .join("\n")
        : section.body;
    const styleBody =
      section.title === "Usage" ||
      section.title === "Flags" ||
      section.title === "Output" ||
      section.title === "Examples" ||
      section.title === "Semantic objects" ||
      section.title === "Filesystem";
    return {
      ...section,
      ...(section.title ? { title: heading(section.title) } : {}),
      body: styleBody ? stylePlainHelpBody(body) : body,
    };
  });
}
