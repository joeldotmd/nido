import cac from "cac";
import type { ProjectSubtype, TrashShow } from "@nido/core";
import type { CatalogRefreshOptions, DaemonCliAction } from "./commands/content-catalog.js";
import type { ContentReadCliOptions } from "./commands/content-read.js";
import type { ContentTreeCliOptions } from "./commands/content-tree.js";
import type { HiddenFlags, PagesOnlyFlag, ViewFlags } from "./commands/content-view.js";
import type { TextOptions } from "./commands/find-text.js";
import type { AdoptCliOptions, UnregisterCliOptions } from "./commands/nests.js";
import type { TransferCliOptions } from "./commands/content-transfer.js";
import type { TrashRestoreChoice } from "./commands/trash.js";
import {
  SETTING_KINDS,
  type FieldGroups,
  type SettingKind,
  type ViewOptions,
} from "./commands/collection-setup.js";
import type { WebCliOptions } from "./commands/web.js";
import { INSTALLED_WEB_PORT } from "./commands/web-plan.js";
import type { WebServiceAction } from "./commands/web-service.js";
import { TRASH_ACTIONS } from "./commands/trash.js";
import {
  VERSIONS_ACTIONS,
  type VersionsAction,
  type VersionsOptions,
} from "./commands/versions.js";
import { type LookBack, LOOK_BACK_ACTIONS } from "./commands/versions-look-back.js";
import type { SetupOutcome } from "./commands/setup.js";
import type { SetupOptions } from "./prompts/setup-prompts.js";
import { MCP_ACTIONS } from "./commands/connected-apps.js";
import { SETTINGS_ACTION_NAMES, type SettingsAction } from "./commands/settings.js";
import { COMMAND_NAMES, renderHelp } from "./help.js";
import {
  AREAS,
  OLD_NAMES,
  WEB_ACTIONS,
  wrongActionMessage,
  type AreaOrService,
} from "./command-shape.js";
import type { WebPairOptions } from "./commands/web-pair.js";
import { DAEMON_ACTIONS } from "./commands/daemon-status.js";
import { unknownCommandMessage } from "./command-suggestion.js";
import { createKindProblem, routeCreateKind } from "./create-kinds.js";
import { keepArgvAsTyped } from "./typed-argv.js";
import {
  TRASH_TYPE_OPTION_DESCRIPTION,
  trashTypeOptionValue,
  TYPE_OPTION_DESCRIPTION,
  typeOptionValue,
} from "./type-option.js";
import { lineRangeValue } from "./line-range.js";
import { NAME_OR_TEXT_NEEDED, needsText, TEXT_GIVEN_TWICE } from "./text-search-messages.js";
import { isUsageError, usageErrorMessage } from "./usage-error.js";
import { isCliIconMode, type CliIconMode } from "./ui/icons.js";
import { configureCliColor, danger, isCliColorMode, type CliColorMode } from "./ui/style.js";

const NEST_OPTION_DESCRIPTION = "Work in this Nest; paths start at its top";
const YES_OPTION_DESCRIPTION = "Go ahead when a field's change rewrites items";

/** An option typed any number of times, as a list. */
const texts = (value: unknown): string[] =>
  value === undefined ? [] : (Array.isArray(value) ? value : [value]).map(String);
const PAGES_ONLY_OPTION_DESCRIPTION = "Show only Nido pages";

type IconOptions = {
  icons?: unknown;
};

type TrashOptions = IconOptions & {
  keepBoth?: boolean;
  replace?: boolean;
  type?: unknown;
};

type HiddenOptions = {
  hideDotfiles?: boolean;
  hideGitIgnored?: boolean;
  hide?: unknown;
  showHidden?: boolean;
};

type ListOptions = IconOptions & HiddenOptions;

/** `list`, `find` and `tree`, which also take `--type`. */
type TypedListOptions = ListOptions & { type?: unknown };

type FindOptions = TypedListOptions & { text?: unknown; regex?: boolean; matchCase?: boolean };

function findOptionsProblem(
  name: unknown,
  { text, regex, matchCase }: FindOptions,
): string | undefined {
  if (Array.isArray(text)) return TEXT_GIVEN_TWICE;
  if (text !== undefined) return undefined;
  if (regex) return needsText("--regex");
  if (matchCase) return needsText("--match-case");
  return name === undefined ? NAME_OR_TEXT_NEEDED : undefined;
}

/** `list` and `pages`, which also take `--pages-only`. */
type PagesOnlyOptions = { pagesOnly?: boolean };

type TreeOptions = TypedListOptions & {
  internal?: boolean;
  depth?: unknown;
  maxEntries?: unknown;
  all?: boolean;
};

type ReadOptions = IconOptions & { raw?: boolean; id?: unknown; lines?: unknown };

type CreatePageOptions = IconOptions & {
  in?: string;
};

type CreateProjectOptions = IconOptions & {
  in?: string;
  template?: unknown;
};

type TransferArgs = IconOptions & {
  yes?: boolean;
  dryRun?: boolean;
  leaveLinks?: boolean;
  leaveLinksIn?: unknown;
  keepBoth?: boolean;
  replace?: boolean;
};
type HistoryOptions = IconOptions & { limit?: unknown };

function humanizeCliError(message: string): string {
  return message.replace(/--([a-z]+(?:[A-Z][A-Za-z]*)+)/g, (_, name) => {
    const kebab = String(name).replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
    return `--${kebab}`;
  });
}

function colorModeFromArgv(argv: string[]): unknown {
  for (let index = 2; index < argv.length; index += 1) {
    const token = argv[index];
    // Words after `--` are arguments, so a file named `--color=never` doesn't set the color.
    if (token === "--") break;
    if (token === "--color") return argv[index + 1];
    if (token?.startsWith("--color=")) return token.slice("--color=".length);
  }
  return undefined;
}

export type CliDeps = {
  version: string;
  /** Runs setup; a `failed` outcome makes the CLI exit with failure. */
  setup(options: SetupOptions): SetupOutcome | Promise<SetupOutcome>;
  useHome(path: string): void | Promise<void>;
  adopt(folder: string | undefined, options: AdoptCliOptions): void | Promise<void>;
  unregister(name: string, options: UnregisterCliOptions): void | Promise<void>;
  contentInspect(path: string, iconMode: CliIconMode): void | Promise<void>;
  contentList(
    path: string,
    iconMode: CliIconMode,
    flags: ViewFlags & PagesOnlyFlag,
  ): void | Promise<void>;
  projects(iconMode: CliIconMode, flags: HiddenFlags): void | Promise<void>;
  pages(iconMode: CliIconMode, flags: HiddenFlags & PagesOnlyFlag): void | Promise<void>;
  find(name: string, iconMode: CliIconMode, flags: ViewFlags): void | Promise<void>;
  /** Without a name, it searches all files. */
  findText(
    name: string | undefined,
    text: TextOptions,
    iconMode: CliIconMode,
    flags: ViewFlags,
  ): void | Promise<void>;
  contentRead(
    path: string,
    iconMode: CliIconMode,
    options: ContentReadCliOptions,
  ): void | Promise<void>;
  contentReadById(
    id: string,
    iconMode: CliIconMode,
    options: ContentReadCliOptions,
  ): void | Promise<void>;
  contentTree(
    path: string,
    iconMode: CliIconMode,
    options: ContentTreeCliOptions,
    flags: ViewFlags,
  ): void | Promise<void>;
  createPage(path: string, iconMode: CliIconMode): void | Promise<void>;
  createChildPage(
    parentPath: string,
    childName: string,
    iconMode: CliIconMode,
  ): void | Promise<void>;
  createProject(path: string, subtype: ProjectSubtype, iconMode: CliIconMode): void | Promise<void>;
  createChildProject(
    parentPath: string,
    childName: string,
    subtype: ProjectSubtype,
    iconMode: CliIconMode,
  ): void | Promise<void>;
  createContainer(path: string, iconMode: CliIconMode): void | Promise<void>;
  createFile(path: string, iconMode: CliIconMode): void | Promise<void>;
  createMarkdown(path: string, iconMode: CliIconMode): void | Promise<void>;
  convert(targetPath: string, targetType: string, iconMode: CliIconMode): void | Promise<void>;
  assess(path: string, iconMode: CliIconMode): void | Promise<void>;
  copy(
    sourcePath: string,
    targetPath: string,
    iconMode: CliIconMode,
    options: TransferCliOptions,
  ): void | boolean | Promise<void | boolean>;
  move(
    sourcePath: string,
    targetPath: string,
    iconMode: CliIconMode,
    options: TransferCliOptions,
  ): void | boolean | Promise<void | boolean>;
  recover(id: string | undefined, iconMode: CliIconMode): void | boolean | Promise<void | boolean>;
  undo(id: string): void | boolean | Promise<void | boolean>;
  rename(path: string, title: string): void | Promise<void>;
  trashAdd(path: string, iconMode: CliIconMode): void | Promise<void>;
  trashList(iconMode: CliIconMode, show: TrashShow): void | Promise<void>;
  trashRestore(
    path: string,
    ifTaken: TrashRestoreChoice | undefined,
    iconMode: CliIconMode,
  ): void | Promise<void>;
  trashEmpty(show: TrashShow): void | Promise<void>;
  versions(action: VersionsAction, options: VersionsOptions): void | Promise<void>;
  /** `nest` is the name typed with `--nest`, or null. */
  lookBack(request: LookBack, nest: string | null): void | Promise<void>;
  delete(path: string, options: { trashed: boolean }): void | Promise<void>;
  linksBroken(): void | boolean | Promise<void | boolean>;
  refreshCatalog(options: CatalogRefreshOptions): void | Promise<void>;
  /** Makes the named Nest's top folder the current one; false, with the reason printed, if not. */
  enterNest(name: string): Promise<boolean>;
  history(path: string | undefined, limit: number, iconMode: CliIconMode): void | Promise<void>;
  identify(path: string): void | Promise<void>;
  fields(path: string): void | Promise<void>;
  /** More than one value only for a multi choice field. */
  set(path: string, name: string, values: string[]): void | Promise<void>;
  unset(path: string, name: string): void | Promise<void>;
  items(path: string, options: { view?: string }): void | Promise<void>;
  /** A field for the Collection at a folder's path, or for the page at a file's. */
  createField(
    path: string,
    name: string,
    type: string,
    choices: string[],
    groups: FieldGroups,
  ): void | Promise<void>;
  createView(
    path: string,
    name: string,
    layout: string,
    options: ViewOptions,
  ): void | Promise<void>;
  /** `yes` goes ahead with a field's change that rewrites items. */
  renameSetting(
    kind: SettingKind,
    path: string,
    name: string,
    to: string,
    options: { yes: boolean },
  ): void | Promise<void>;
  deleteSetting(
    kind: SettingKind,
    path: string,
    name: string,
    options: { yes: boolean },
  ): void | Promise<void>;
  /** Without an action, runs the monitor in the terminal. */
  daemon(action: DaemonCliAction | undefined): void | Promise<void>;
  web(options: WebCliOptions): void | Promise<void>;
  webService(action: WebServiceAction): void | Promise<void>;
  webPair(options: WebPairOptions): void | Promise<void>;
  mcp(): void | Promise<void>;
  listApps(): void | Promise<void>;
  removeApp(word: string): void | Promise<void>;
  setApp(word: string, choice: string, options: { yes: boolean }): void | Promise<void>;
  settings(action: SettingsAction, args: string[]): void | Promise<void>;
  finishHumanOutput(): void;
  printError(message: string): void;
  setExitCode(code: number): void;
};

export function createCli(deps: CliDeps) {
  const cli = cac("nido");

  cli.option("--color <when>", "Color output: auto, always, never", { default: "auto" });

  const iconModeFor = (options: IconOptions): CliIconMode | undefined => {
    // Commands that ignore option defaults get no `--icons` default.
    const iconMode = options.icons ?? "auto";
    if (isCliIconMode(iconMode)) return iconMode;

    deps.printError(
      danger(`Invalid --icons value "${String(iconMode)}". Use auto, unicode, ascii, or none.`),
    );
    deps.setExitCode(1);
    return undefined;
  };

  const addIconOption = <T extends ReturnType<typeof cli.command>>(command: T): T =>
    command.option("--icons <mode>", "Icon mode for human output: auto, unicode, ascii, or none", {
      default: "auto",
    });

  // A hidden-file flag left out uses the setting, so these commands must not get option defaults
  // (cac would otherwise set `--no-hide-dotfiles`'s `hideDotfiles` to true).
  const addHiddenOptions = <T extends ReturnType<typeof cli.command>>(command: T): T =>
    command
      .option("--hide-dotfiles", "Hide dotfiles (files.hideDotfiles)")
      .option("--no-hide-dotfiles", "Show dotfiles")
      .option("--hide-git-ignored", "Hide Git-ignored items (files.hideGitIgnored)")
      .option("--no-hide-git-ignored", "Show Git-ignored items, dimmed")
      .option("--hide <pattern>", "Also hide paths matching this pattern; repeatable (files.hide)")
      .option("--show-hidden", "Show everything the rules hide, dimmed");

  const hiddenFlags = (options: HiddenOptions): HiddenFlags => ({
    ...(options.hideDotfiles !== undefined && { hideDotfiles: options.hideDotfiles }),
    ...(options.hideGitIgnored !== undefined && { hideGitIgnored: options.hideGitIgnored }),
    ...(options.hide !== undefined && { hide: [options.hide].flat().map(String) }),
    ...(options.showHidden !== undefined && { showHidden: options.showHidden }),
  });

  const addTypeOption = <T extends ReturnType<typeof cli.command>>(command: T): T =>
    command.option("-t, --type <kind>", TYPE_OPTION_DESCRIPTION);

  /** The flags with `--type`'s types, or undefined, with the reason printed, if one isn't a type. */
  const typedFlags = (command: string, options: TypedListOptions): ViewFlags | undefined => {
    const value = typeOptionValue(command, options.type);
    if ("problem" in value) {
      deps.printError(danger(value.problem));
      deps.setExitCode(1);
      return undefined;
    }
    return { ...hiddenFlags(options), ...(value.types.length > 0 && { types: value.types }) };
  };

  const parseIntegerOption = (
    name: string,
    value: unknown,
    minimum: number,
  ): number | undefined => {
    if (value === undefined) return undefined;
    // `NUMBER_OPTIONS` makes these options numbers, so anything else is not a number.
    if (typeof value !== "number" || !Number.isInteger(value) || value < minimum) {
      deps.printError(danger(`${name} must be an integer >= ${minimum}.`));
      deps.setExitCode(1);
      return Number.NaN;
    }
    return value;
  };

  /**
   * The action typed for an area or a service, if it has it. An area typed alone prints its help,
   * and a wrong action gets the shared refusal; both return undefined.
   */
  const actionFor = <A extends string>(
    name: AreaOrService,
    actions: readonly A[],
    action: unknown,
  ): A | undefined => {
    if (action === undefined) {
      cli.outputHelp();
      return undefined;
    }
    const known = actions.find((candidate) => candidate === action);
    if (known) return known;
    // The name as typed, so `nido monitor bogus` is refused as `nido monitor`.
    const typed = cli.matchedCommandName ?? name;
    // A removed action, such as `daemon run`, is an old name: refused like an unknown command.
    const oldName = `${typed} ${String(action)}`;
    deps.printError(
      danger(
        OLD_NAMES.has(oldName)
          ? unknownCommandMessage(oldName, oldName.split(" "), COMMAND_NAMES, OLD_NAMES)
          : wrongActionMessage(name, typed, String(action)),
      ),
    );
    deps.setExitCode(1);
    return undefined;
  };

  const projectSubtypeFor = (value: unknown): ProjectSubtype | undefined => {
    const subtype = value ?? "general";
    if (
      subtype === "general" ||
      subtype === "software" ||
      subtype === "research" ||
      subtype === "lightweight"
    ) {
      return subtype;
    }
    deps.printError(
      danger(
        `Invalid --template value "${String(value)}". Use general, software, research, or lightweight.`,
      ),
    );
    deps.setExitCode(1);
    return undefined;
  };

  cli
    .command("setup", "~ Create your first Nido nest (Human & AI Shared Workspace)")
    .option("--home <path>", "If your saved Home can't be found: use this existing Home")
    .option(
      "--new-home",
      "If your saved Home can't be found: create a new Home (needs --yes and a terminal)",
    )
    .option("--yes", "Confirm --new-home")
    .action(async (options: { home?: unknown; newHome?: boolean; yes?: boolean }) => {
      const outcome = await deps.setup({
        ...(options.home !== undefined && { home: String(options.home) }),
        ...(options.newHome && { newHome: true }),
        ...(options.yes && { yes: true }),
      });
      // Stopping on purpose isn't a failure; setup that couldn't continue is.
      if (outcome === "failed") deps.setExitCode(1);
    });

  cli
    .command("home [action] [path]", "Choose which Nido Home this account uses")
    .example("nido home use ~/nido")
    .action((action: unknown, path: unknown) => {
      if (!actionFor("home", AREAS.home, action)) return;
      if (path === undefined) {
        deps.printError(danger("Usage: `nido home use <path>`"));
        deps.setExitCode(1);
        return;
      }
      return deps.useHome(String(path));
    });

  cli
    .command(
      "nest [action] [target]",
      "Make an existing folder a Nest, or take a Nest off your Home's list",
    )
    .option("--name <name>", "The Nest's name (default: the folder's name)")
    .option("--purpose <purpose>", "personal, work, or personal-work (default: personal)")
    .option("--slug <slug>", "The Nest's slug in the Home's list (default: the folder's name)")
    .option("--dry-run", "Show what it would change, and change nothing")
    .example("nido nest adopt ~/nido/nests/notes --dry-run")
    .example("nido nest adopt --name Notes --purpose work")
    .example("nido nest unregister notes --dry-run")
    .action(
      (
        action: unknown,
        target: unknown,
        options: { name?: unknown; purpose?: unknown; slug?: unknown; dryRun?: boolean },
      ) => {
        const nestAction = actionFor("nest", AREAS.nest, action);
        if (!nestAction) return;
        const dryRun = options.dryRun ? { dryRun: true } : {};
        if (nestAction === "adopt") {
          return deps.adopt(target === undefined ? undefined : String(target), {
            ...(options.name !== undefined && { name: String(options.name) }),
            ...(options.purpose !== undefined && { purpose: String(options.purpose) }),
            ...(options.slug !== undefined && { slug: String(options.slug) }),
            ...dryRun,
          });
        }
        const refuse = (message: string) => {
          deps.printError(danger(message));
          deps.setExitCode(1);
        };
        // cac's own lines for a missing argument, or for an option another command takes.
        if (target === undefined) {
          refuse(
            usageErrorMessage(
              "missing required args for command `nest unregister <name>`",
              "nest unregister",
              cli.rawArgs,
            ),
          );
          return;
        }
        const adoptOption = (["name", "purpose", "slug"] as const).find(
          (option) => options[option] !== undefined,
        );
        if (adoptOption) {
          refuse(
            usageErrorMessage(
              `Unknown option \`--${adoptOption}\``,
              "nest unregister",
              cli.rawArgs,
              () => ["nest adopt"],
            ),
          );
          return;
        }
        return deps.unregister(String(target), dryRun);
      },
    );

  addIconOption(
    cli
      .command("inspect [path]", "Inspect a content node (default: current directory)")
      .option("-n, --nest <name>", NEST_OPTION_DESCRIPTION)
      .example("nido inspect")
      .example("nido inspect ./notes"),
  ).action(async (path: string | undefined, options: IconOptions) => {
    const iconMode = iconModeFor(options);
    if (!iconMode) return;
    await deps.contentInspect(path ?? ".", iconMode);
  });

  addIconOption(
    cli
      .command("read [path]", "Read normalized content")
      .option("-n, --nest <name>", NEST_OPTION_DESCRIPTION)
      .option("--id <id>", "Read the item with this ID, in any Nest")
      .option("--raw", "Print raw Markdown instead of the terminal preview")
      .option("--lines <range>", "Show only these lines, such as 10 or 10-20")
      .example("nido read ./notes.md")
      .example("nido read ./notes.md --lines 10-20")
      .example("nido read ./notes.md --raw")
      .example("nido read ./.env")
      .example("nido read --id 0198c0de-0000-7000-8000-000000000000"),
  ).action(async (path: string | undefined, options: ReadOptions) => {
    const iconMode = iconModeFor(options);
    if (!iconMode) return;
    const lines = options.lines === undefined ? undefined : lineRangeValue(options.lines);
    if (lines && "problem" in lines) {
      deps.printError(danger(lines.problem));
      deps.setExitCode(1);
      return;
    }
    const readOptions = { raw: options.raw ?? false, ...(lines && { lines }) };
    if ((path === undefined) === (options.id === undefined)) {
      deps.printError(danger("Usage: `nido read <path>` or `nido read --id <id>`"));
      deps.setExitCode(1);
      return;
    }
    if (options.id !== undefined)
      await deps.contentReadById(String(options.id), iconMode, readOptions);
    else await deps.contentRead(String(path), iconMode, readOptions);
  });

  cli
    .command(
      "catalog [action]",
      "Refresh the catalog with changes made in your Nests outside Nido's apps",
    )
    .option("--all", "Refresh every Nest (the default outside a Nest)")
    .option("-n, --nest <name>", "Refresh only the Nest with this name")
    .action((action: unknown, options: { all?: boolean; nest?: unknown }) => {
      if (!actionFor("catalog", AREAS.catalog, action)) return;
      return deps.refreshCatalog({
        ...(options.all && { all: true }),
        ...(options.nest !== undefined && { nest: String(options.nest) }),
      });
    });

  addIconOption(
    cli
      .command("history [path]", "Show recent content history")
      .option("-n, --nest <name>", NEST_OPTION_DESCRIPTION)
      .option("--limit <n>", "Maximum events to show", { default: 100 }),
  ).action(async (path: string | undefined, options: HistoryOptions) => {
    const iconMode = iconModeFor(options);
    if (!iconMode) return;
    const limit = parseIntegerOption("--limit", options.limit, 1);
    if (limit === undefined || Number.isNaN(limit)) return;
    await deps.history(path, limit, iconMode);
  });

  cli
    .command("identify <path>", "Give an item a stable ID")
    .option("-n, --nest <name>", NEST_OPTION_DESCRIPTION)
    .action((path: string) => deps.identify(path));

  cli
    .command("fields <path>", "Show a page's fields")
    .option("-n, --nest <name>", NEST_OPTION_DESCRIPTION)
    .action((path: string) => deps.fields(path));

  cli
    .command("set <path> <field> <...values>", "Set a page's field")
    .option("-n, --nest <name>", NEST_OPTION_DESCRIPTION)
    .example("nido set tasks/plan.md status Done")
    .example("nido set tasks/plan.md tags login web")
    .example("nido set tasks/plan.md points -- -3")
    .action((path: string, name: string, values: unknown[]) =>
      deps.set(path, name, values.map(String)),
    );

  cli
    .command("unset <path> <field>", "Clear a page's field")
    .option("-n, --nest <name>", NEST_OPTION_DESCRIPTION)
    .action((path: string, name: string) => deps.unset(path, name));

  cli
    .command("items <path>", "List a Collection's items")
    .option("--view <name>", "Choose a view (default: the first view)")
    .option("-n, --nest <name>", NEST_OPTION_DESCRIPTION)
    .example("nido items tasks")
    .example('nido items tasks --view "This week"')
    .action((path: string, options: { view?: unknown }) =>
      deps.items(path, options.view === undefined ? {} : { view: String(options.view) }),
    );

  cli
    .command("daemon [action]", "Start Nido's background monitor")
    .alias("monitor")
    .action((action: string | undefined) => {
      if (action === undefined) return deps.daemon(undefined);
      const daemonAction = actionFor("daemon", DAEMON_ACTIONS, action);
      if (!daemonAction) return;
      return deps.daemon(daemonAction);
    });

  cli
    .command("web [action]", "Run the API and the Web app here, until Ctrl+C")
    .option(
      "--port <n>",
      "Run `nido web` on this port or fail if it's taken. For `nido web pair`, use the running Web app's port.",
    )
    .example("nido web")
    .example("nido web --port 6441")
    .example("nido web install")
    .example("nido web pair")
    .action((action: string | undefined, options: { port?: unknown }) => {
      if (action === undefined) {
        return deps.web({ ...(options.port !== undefined && { port: String(options.port) }) });
      }
      const service = actionFor("web", WEB_ACTIONS, action);
      if (!service) return;
      if (service === "pair") {
        return deps.webPair({ ...(options.port !== undefined && { port: String(options.port) }) });
      }
      if (options.port !== undefined) {
        deps.printError(
          danger(
            `Unable to use \`--port\` with \`nido web ${action}\`: the Web app service always uses port ${INSTALLED_WEB_PORT}.`,
          ),
        );
        deps.setExitCode(1);
        return;
      }
      return deps.webService(service);
    });

  cli
    .command("mcp [action] [app] [choice]", "Allow connected apps to use your files")
    .option("-y, --yes", "Confirm that a human allowed changes")
    .example("nido mcp list")
    .example("nido mcp set chatgpt write")
    .example("nido mcp set chatgpt read")
    .example("nido mcp remove chatgpt")
    .example("claude mcp add --scope user nido -- nido mcp")
    .example("codex mcp add nido -- nido mcp")
    .action((action: string | undefined, app: unknown, choice: unknown, options) => {
      if (action === undefined) return deps.mcp();
      const mcpAction = actionFor("mcp", MCP_ACTIONS, action);
      if (!mcpAction) return;
      if (mcpAction === "list") return deps.listApps();
      const isSet = mcpAction === "set";
      if (app === undefined || (isSet && choice === undefined)) {
        const usage = isSet ? "set <app> <read|write> [--yes]" : "remove <app>";
        deps.printError(danger(`Usage: \`nido mcp ${usage}\``));
        deps.setExitCode(1);
        return;
      }
      if (!isSet) return deps.removeApp(String(app));
      return deps.setApp(String(app), String(choice), { yes: Boolean(options.yes) });
    });

  cli
    .command("settings [action] [...args]", "View and change Nido settings")
    .example("nido settings list")
    .example("nido settings set appearance.theme nido-dark")
    .action((action: unknown, args: unknown[]) => {
      const settingsAction: SettingsAction | undefined = actionFor(
        "settings",
        SETTINGS_ACTION_NAMES,
        action,
      );
      if (!settingsAction) return;
      return deps.settings(settingsAction, args.map(String));
    });

  addTypeOption(
    addHiddenOptions(
      addIconOption(
        cli
          .command("list [path]", "List immediate content children (default: current directory)", {
            ignoreOptionDefaultValue: true,
          })
          .option("-n, --nest <name>", NEST_OPTION_DESCRIPTION)
          .option("--pages-only", PAGES_ONLY_OPTION_DESCRIPTION)
          .example("nido list")
          .example("nido list ./notes --show-hidden")
          .example("nido list -t page -t folder")
          .example("nido list --pages-only"),
      ),
    ),
  ).action(async (path: string | undefined, options: TypedListOptions & PagesOnlyOptions) => {
    const iconMode = iconModeFor(options);
    if (!iconMode) return;
    const flags = typedFlags("list", options);
    if (!flags) return;
    await deps.contentList(path ?? ".", iconMode, {
      ...flags,
      ...(options.pagesOnly && { pagesOnly: true }),
    });
  });

  addHiddenOptions(
    addIconOption(
      cli
        .command("projects", "List the current Nest's Projects", {
          ignoreOptionDefaultValue: true,
        })
        .option("-n, --nest <name>", NEST_OPTION_DESCRIPTION)
        .example("nido projects")
        .example("nido projects --show-hidden"),
    ),
  ).action(async (options: ListOptions) => {
    const iconMode = iconModeFor(options);
    if (!iconMode) return;
    await deps.projects(iconMode, hiddenFlags(options));
  });

  addHiddenOptions(
    addIconOption(
      cli
        .command("pages", "List the current Nest's pages by folder", {
          ignoreOptionDefaultValue: true,
        })
        .option("-n, --nest <name>", NEST_OPTION_DESCRIPTION)
        .option("--pages-only", PAGES_ONLY_OPTION_DESCRIPTION)
        .example("nido pages")
        .example("nido pages --show-hidden")
        .example("nido pages --pages-only"),
    ),
  ).action(async (options: ListOptions & PagesOnlyOptions) => {
    const iconMode = iconModeFor(options);
    if (!iconMode) return;
    await deps.pages(iconMode, {
      ...hiddenFlags(options),
      ...(options.pagesOnly && { pagesOnly: true }),
    });
  });

  addTypeOption(
    addHiddenOptions(
      addIconOption(
        cli
          .command("find [name]", "Find by name or pattern, or search for text in files", {
            ignoreOptionDefaultValue: true,
          })
          .option("-n, --nest <name>", NEST_OPTION_DESCRIPTION)
          .option("--text <text>", "Only show files containing this text and print matching lines")
          .option("--regex", "Treat the text as a regular expression")
          .option("--match-case", "Match uppercase and lowercase letters exactly")
          .example("nido find roadmap")
          .example('nido find "*.pdf"')
          .example("nido find notes --nest work")
          .example("nido find notes -t page -t folder")
          .example('nido find "*.ts" --text "total("'),
      ),
    ),
  ).action(async (name: unknown, options: FindOptions) => {
    const iconMode = iconModeFor(options);
    if (!iconMode) return;
    const flags = typedFlags("find", options);
    if (!flags) return;
    const problem = findOptionsProblem(name, options);
    if (problem) {
      deps.printError(danger(problem));
      deps.setExitCode(1);
      return;
    }
    const { text, regex = false, matchCase = false } = options;
    if (text === undefined) {
      await deps.find(String(name), iconMode, flags);
      return;
    }
    await deps.findText(
      name === undefined ? undefined : String(name),
      { text: String(text), regex, matchCase },
      iconMode,
      flags,
    );
  });

  addTypeOption(
    addHiddenOptions(
      addIconOption(
        cli
          .command("tree [path]", "Show a bounded content tree (default: current directory)", {
            ignoreOptionDefaultValue: true,
          })
          .option("-n, --nest <name>", NEST_OPTION_DESCRIPTION)
          .option("--internal", "Include protected/system and Git-internal content")
          .option("--depth <n>", "Maximum tree depth")
          .option("--max-entries <n>", "Maximum number of tree entries")
          .option("--all", "Expand tree limits while keeping traversal bounded")
          .example("nido tree")
          .example("nido tree ./notes --depth 3")
          .example("nido tree -t project"),
      ),
    ),
  ).action(async (path: string | undefined, options: TreeOptions) => {
    const iconMode = iconModeFor(options);
    if (!iconMode) return;
    const flags = typedFlags("tree", options);
    if (!flags) return;

    const maxDepth = parseIntegerOption("--depth", options.depth, 0);
    if (Number.isNaN(maxDepth)) return;
    const maxEntries = parseIntegerOption("--max-entries", options.maxEntries, 1);
    if (Number.isNaN(maxEntries)) return;

    await deps.contentTree(
      path ?? ".",
      iconMode,
      {
        ...(maxDepth !== undefined ? { maxDepth } : {}),
        ...(maxEntries !== undefined ? { maxEntries } : {}),
        includeInternal: options.internal ?? false,
        all: options.all ?? false,
      },
      flags,
    );
  });

  cli
    .command("create [kind] [...args]", "Create a Nido object or filesystem entry")
    // An unknown kind is the problem to report, not the options typed after it.
    .allowUnknownOptions()
    .action((kind: string | undefined, _args: unknown, options: Record<string, unknown>) => {
      // `--color` has a default, so it is always there.
      const typedOptions = Object.keys(options).some((key) => key !== "--" && key !== "color");
      if (kind === undefined && !typedOptions) {
        cli.outputHelp();
        return;
      }
      deps.printError(danger(createKindProblem(kind)));
      deps.setExitCode(1);
    });

  addIconOption(
    cli
      .command("create page <name>", "Create a Nido page")
      .option("-n, --nest <name>", NEST_OPTION_DESCRIPTION)
      .option("--in <path>", "Create inside an existing page or folder")
      .example("nido create page notes")
      .example("nido create page child --in notes"),
  ).action(async (pathOrName: string, options: CreatePageOptions) => {
    const iconMode = iconModeFor(options);
    if (!iconMode) return;
    if (options.in) {
      await deps.createChildPage(options.in, pathOrName, iconMode);
      return;
    }
    await deps.createPage(pathOrName, iconMode);
  });

  addIconOption(
    cli
      .command("create project <name>", "Create a semantic Nido Project")
      .option("-n, --nest <name>", NEST_OPTION_DESCRIPTION)
      .option("--template <type>", "Project template: general, software, research, lightweight", {
        default: "general",
      })
      .option("--in <path>", "Create inside an existing folder")
      .example("nido create project launch-plan")
      .example("nido create project app --template software")
      .example("nido create project experiment --template research --in projects"),
  ).action(async (pathOrName: string, options: CreateProjectOptions) => {
    const iconMode = iconModeFor(options);
    if (!iconMode) return;
    const subtype = projectSubtypeFor(options.template);
    if (!subtype) return;
    if (options.in) {
      await deps.createChildProject(options.in, pathOrName, subtype, iconMode);
      return;
    }
    await deps.createProject(pathOrName, subtype, iconMode);
  });

  addIconOption(
    cli
      .command("create folder <path>", "Create a folder")
      .option("-n, --nest <name>", NEST_OPTION_DESCRIPTION)
      .example("nido create folder notes")
      .example("nido create directory notes"),
  ).action(async (path: string, options: IconOptions) => {
    const iconMode = iconModeFor(options);
    if (!iconMode) return;
    await deps.createContainer(path, iconMode);
  });

  addIconOption(
    cli
      .command("create markdown <path>", "Create standalone Markdown")
      .option("-n, --nest <name>", NEST_OPTION_DESCRIPTION)
      .example("nido create markdown notes"),
  ).action(async (path: string, options: IconOptions) => {
    const iconMode = iconModeFor(options);
    if (!iconMode) return;
    await deps.createMarkdown(path, iconMode);
  });

  addIconOption(
    cli
      .command("create file <path>", "Create an empty ordinary file")
      .option("-n, --nest <name>", NEST_OPTION_DESCRIPTION)
      .example("nido create file data.json"),
  ).action(async (path: string, options: IconOptions) => {
    const iconMode = iconModeFor(options);
    if (!iconMode) return;
    await deps.createFile(path, iconMode);
  });

  cli
    .command("create field <path> <name> <type> [...choices]", "Create a field")
    .option("-n, --nest <name>", NEST_OPTION_DESCRIPTION)
    .option("--in-progress <status>", "A status in In progress (any number of times)")
    .option("--done <status>", "A status in Done (any number of times)")
    .example("nido create field tasks points number")
    .example("nido create field tasks priority single-choice Low Medium High")
    .example("nido create field tasks stage status Backlog --in-progress Doing --done Shipped")
    .example("nido create field notes.md mood text")
    .action(
      (
        path: string,
        name: string,
        type: string,
        choices: unknown[],
        options: { inProgress?: unknown; done?: unknown },
      ) =>
        deps.createField(String(path), String(name), String(type), choices.map(String), {
          inProgress: texts(options.inProgress),
          done: texts(options.done),
        }),
    );

  cli
    .command("create view <path> <name> <layout>", "Create a Collection's view")
    .option("-n, --nest <name>", NEST_OPTION_DESCRIPTION)
    .option("--group <field>", "Group its items by this field")
    .option("--sort <field>", "Sort its items by this field")
    .option("--descending", "Sort from the last to the first")
    .option("--show <field>", "Show this field (any number of times, in order)")
    .example("nido create view tasks Board board --group status")
    .example("nido create view tasks Soon list --sort due --show due --show status")
    .action(
      (
        path: string,
        name: string,
        layout: string,
        options: { group?: unknown; sort?: unknown; descending?: boolean; show?: unknown },
      ) =>
        deps.createView(String(path), String(name), String(layout), {
          ...(options.group !== undefined && { group: String(options.group) }),
          ...(options.sort !== undefined && { sort: String(options.sort) }),
          descending: options.descending === true,
          show: texts(options.show),
        }),
    );

  addIconOption(
    cli
      .command("convert <target> <type>", "Convert existing content to another Nido type")
      .option("-n, --nest <name>", NEST_OPTION_DESCRIPTION)
      .example("nido convert ./existing page")
      .example("nido convert ./existing project"),
  ).action(async (targetPath: string, targetType: string, options: IconOptions) => {
    const iconMode = iconModeFor(options);
    if (!iconMode) return;
    await deps.convert(targetPath, targetType, iconMode);
  });

  addIconOption(
    cli
      .command("assess [path]", "Assess Nido compatibility and required changes")
      .option("-n, --nest <name>", NEST_OPTION_DESCRIPTION)
      .example("nido assess")
      .example("nido assess ./notes.md"),
  ).action(async (path: string | undefined, options: IconOptions) => {
    const iconMode = iconModeFor(options);
    if (!iconMode) return;
    await deps.assess(path ?? ".", iconMode);
  });

  for (const operation of ["copy", "move"] as const) {
    const command = cli
      .command(
        `${operation} <source> <target>`,
        `${operation === "copy" ? "Copy" : "Move"} content safely`,
      )
      .option("-n, --nest <name>", NEST_OPTION_DESCRIPTION);
    // A move runs right away, so only a copy has an approval to give.
    if (operation === "copy") {
      command.option("-y, --yes", "Approve the reviewed transfer without an interactive prompt");
    }
    command
      .option("--dry-run", "Preview the transfer plan without changing files")
      .option("--keep-both", "When the name is taken, use a new name")
      .option("--replace", "When the name is taken, move the existing item to trash first")
      .option(
        "--leave-links",
        "Leave every link as written; the preview will list links that would break",
      )
      .option(
        "--leave-links-in <path>",
        "Leave the links in this file or folder as written; repeatable",
      );
    addIconOption(
      command
        .example(`nido ${operation} ./notes.md inbox/notes.md --dry-run`)
        .example(`nido ${operation} ./notes.md inbox/notes.md`),
    ).action(async (sourcePath: string, targetPath: string, options: TransferArgs) => {
      if (options.keepBoth && options.replace) {
        deps.printError(
          danger(
            `Unable to run \`nido ${operation}\`: choose either \`--keep-both\` or \`--replace\`.`,
          ),
        );
        deps.setExitCode(1);
        return;
      }
      const iconMode = iconModeFor(options);
      if (!iconMode) return;
      await deps[operation](sourcePath, targetPath, iconMode, {
        ...(operation === "copy" && { yes: options.yes ?? false }),
        dryRun: options.dryRun ?? false,
        leaveLinks: options.leaveLinks === true,
        leaveLinksIn: [options.leaveLinksIn ?? []].flat().map(String),
        ...(options.keepBoth && { ifTaken: "keep-both" as const }),
        ...(options.replace && { ifTaken: "replace" as const }),
      });
    });
  }

  addIconOption(
    cli
      .command("recover [id]", "Finish an interrupted move, copy or undo")
      .option("-n, --nest <name>", NEST_OPTION_DESCRIPTION)
      .example("nido recover")
      .example("nido recover 019a4b2e-0000-7000-8000-0000000000a1"),
  ).action(async (id: string | undefined, options: IconOptions) => {
    const iconMode = iconModeFor(options);
    if (!iconMode) return;
    await deps.recover(id, iconMode);
  });

  cli
    .command("rename <page> <title> [...setting]", "Rename a page, or a field or a view")
    .option("-n, --nest <name>", NEST_OPTION_DESCRIPTION)
    .option("-y, --yes", YES_OPTION_DESCRIPTION)
    .example('nido rename untitled "Trip plan"')
    .example("nido rename field tasks status stage --yes")
    .example('nido rename view tasks Board "By status"')
    .action(async (page: string, title: string, setting: unknown[], options: { yes?: boolean }) => {
      // `rename field <path> <name> <to>` and `rename view …`; a page's path and title come alone.
      const kind = SETTING_KINDS.find((known) => known === String(page));
      if (kind !== undefined && setting.length === 2) {
        await deps.renameSetting(kind, String(title), String(setting[0]), String(setting[1]), {
          yes: options.yes === true,
        });
        return;
      }
      if (setting.length > 0) {
        deps.printError(
          danger(
            "Usage: `nido rename <page> <title>`, with the title in quotes, or `nido rename field|view <path> <name> <to>`",
          ),
        );
        deps.setExitCode(1);
        return;
      }
      await deps.rename(String(page), String(title));
    });

  cli
    .command("undo <id>", "Undo a change by its ID")
    .option("-n, --nest <name>", NEST_OPTION_DESCRIPTION)
    .example("nido undo 019a4b2e-0000-7000-8000-0000000000a1")
    .action(async (id: unknown) => {
      await deps.undo(String(id));
    });

  addIconOption(
    cli
      .command("trash [action] [path]", "Manage the current Nest's trash")
      .option("-n, --nest <name>", NEST_OPTION_DESCRIPTION)
      .option("--keep-both", "When the name is taken, restore the item with a new name")
      .option("--replace", "When the name is taken, move the existing item to trash first")
      .option("-t, --type <kind>", TRASH_TYPE_OPTION_DESCRIPTION)
      .example("nido trash add inbox/boarding-pass.pdf")
      .example("nido trash list")
      .example("nido trash list -t page")
      .example("nido trash restore inbox/boarding-pass.pdf")
      .example("nido trash empty"),
  ).action(async (typedAction: unknown, path: unknown, options: TrashOptions) => {
    const action = actionFor("trash", TRASH_ACTIONS, typedAction);
    if (!action) return;
    const choice = options.keepBoth ? "keep-both" : options.replace ? "replace" : undefined;
    const usage = {
      add: "Usage: `nido trash add <path>`",
      list: "Usage: `nido trash list`",
      restore: "Usage: `nido trash restore <path> [--keep-both | --replace]`",
      empty: "Usage: `nido trash empty`",
    }[action];
    const refuse = (line: string) => {
      deps.printError(danger(line));
      deps.setExitCode(1);
    };
    if (action !== "restore" && choice !== undefined) {
      const flag = choice === "keep-both" ? "--keep-both" : "--replace";
      refuse(
        `Unable to run \`nido trash ${action}\`: \`${flag}\` is only for \`nido trash restore\`.`,
      );
      return;
    }
    if (options.keepBoth && options.replace) {
      refuse("Unable to run `nido trash restore`: choose either `--keep-both` or `--replace`.");
      return;
    }
    const listed = action === "list" || action === "empty";
    if (!listed && options.type !== undefined) {
      refuse(
        `Unable to run \`nido trash ${action}\`: \`--type\` is only for \`nido trash list\` and \`nido trash empty\`.`,
      );
      return;
    }
    const typed = trashTypeOptionValue(`trash ${action}`, options.type);
    if ("problem" in typed) {
      refuse(typed.problem);
      return;
    }
    const takesPath = action === "add" || action === "restore";
    if (takesPath ? path === undefined : path !== undefined) {
      refuse(usage);
      return;
    }
    const iconMode = iconModeFor(options);
    if (!iconMode) return;
    if (action === "add") await deps.trashAdd(String(path), iconMode);
    else if (action === "list") await deps.trashList(iconMode, typed.show);
    else if (action === "empty") await deps.trashEmpty(typed.show);
    else await deps.trashRestore(String(path), choice, iconMode);
  });

  cli
    .command(
      "versions [action] [target] [path]",
      "See saved versions, or turn the current Nest's version history on or off",
    )
    .option("-n, --nest <name>", NEST_OPTION_DESCRIPTION)
    .option("--deleted", "For list: list the deleted items")
    .option("--limit <n>", "For list: maximum versions or items to show (default: 100)")
    .option(
      "--against <version>",
      "For diff: compare with current, previous, or another version (default: current)",
    )
    .option("--yes", "For on: save a large first version without asking")
    .option("--excluded", "For status: list the pages a `.gitignore` file excludes")
    .example("nido versions list notes/plan.md")
    .example("nido versions list --deleted")
    .example("nido versions show a1b2c3d4 notes/plan.md > old-plan.md")
    .example("nido versions diff a1b2c3d4 notes/plan.md")
    .example("nido versions diff a1b2c3d4 --against previous")
    .example("nido versions on")
    .example("nido versions status --excluded")
    .action(
      async (
        typedAction: unknown,
        target: string | undefined,
        path: string | undefined,
        options: {
          nest?: unknown;
          deleted?: true;
          limit?: unknown;
          against?: unknown;
          yes?: true;
          excluded?: true;
        },
      ) => {
        const action = actionFor(
          "versions",
          [...LOOK_BACK_ACTIONS, ...VERSIONS_ACTIONS],
          typedAction,
        );
        if (!action) return;
        const refuse = (line: string) => {
          deps.printError(danger(line));
          deps.setExitCode(1);
        };
        const owners = {
          deleted: "list",
          limit: "list",
          against: "diff",
          yes: "on",
          excluded: "status",
        } as const;
        for (const flag of ["deleted", "limit", "against", "yes", "excluded"] as const) {
          if (options[flag] === undefined || owners[flag] === action) continue;
          refuse(
            `Unable to run \`nido versions ${action}\`: \`--${flag}\` is only for \`nido versions ${owners[flag]}\`.`,
          );
          return;
        }
        const nest = options.nest === undefined ? null : String(options.nest);
        if (action === "list") {
          if (path !== undefined) return refuse("Usage: `nido versions list [path]`");
          const limit = parseIntegerOption("--limit", options.limit ?? 100, 1);
          if (limit === undefined || Number.isNaN(limit)) return;
          const deleted = options.deleted === true;
          return deps.lookBack({ action, path: target, deleted, limit }, nest);
        }
        if (action === "show" || action === "diff") {
          if (target === undefined) {
            return refuse(`Usage: \`nido versions ${action} <version> [path]\``);
          }
          if (action === "show") return deps.lookBack({ action, version: target, path }, nest);
          const against = String(options.against ?? "current");
          return deps.lookBack({ action, version: target, path, against }, nest);
        }
        if (target !== undefined) return refuse(`Usage: \`nido versions ${action}\``);
        await deps.versions(action, {
          yes: options.yes === true,
          excluded: options.excluded === true,
          nest,
        });
      },
    );

  cli
    .command("delete [path] [...setting]", "Delete an item permanently, or a field or a view")
    .option("-n, --nest <name>", NEST_OPTION_DESCRIPTION)
    .option("--trashed", "Delete an item from the trash")
    .option("-y, --yes", YES_OPTION_DESCRIPTION)
    .example("nido delete inbox/boarding-pass.pdf")
    .example("nido delete --trashed inbox/boarding-pass.pdf")
    .example("nido delete field tasks priority --yes")
    .action(
      async (path: unknown, setting: unknown[], options: { trashed?: boolean; yes?: boolean }) => {
        // `delete field <path> <name>` and `delete view <path> <name>`; an item's path comes alone.
        const kind = SETTING_KINDS.find((known) => known === path);
        if (kind !== undefined && setting.length === 2 && !options.trashed) {
          await deps.deleteSetting(kind, String(setting[0]), String(setting[1]), {
            yes: options.yes === true,
          });
          return;
        }
        if (setting.length > 0) {
          deps.printError(
            danger("Usage: `nido delete <path>`, or `nido delete field|view <path> <name>`"),
          );
          deps.setExitCode(1);
          return;
        }
        if (path === undefined) {
          deps.printError(
            danger(
              options.trashed
                ? "Usage: `nido delete --trashed <path>`"
                : "Usage: `nido delete <path>`",
            ),
          );
          deps.setExitCode(1);
          return;
        }
        await deps.delete(String(path), { trashed: options.trashed === true });
      },
    );

  cli
    .command("links", "Check the links in the current Nest's Markdown")
    .option("-n, --nest <name>", NEST_OPTION_DESCRIPTION)
    .option("--broken", "List all broken links")
    .example("nido links --broken")
    .action(async (options: { broken?: boolean }) => {
      // Listing broken links is the only check so far, so without it the help says what to type.
      if (options.broken !== true) {
        cli.outputHelp();
        return;
      }
      await deps.linksBroken();
    });

  // cac's matchedCommandName is the word typed, such as the alias `monitor`. Help is keyed by
  // the command's own name, so `nido monitor --help` shows the daemon's help.
  cli.help((sections) => renderHelp(sections, cli.matchedCommand?.name, deps.version));
  cli.version(deps.version);

  const runMatchedCommand = cli.runMatchedCommand.bind(cli);
  cli.runMatchedCommand = async (...args: Parameters<typeof runMatchedCommand>) => {
    const commandName = cli.matchedCommandName;
    let result: unknown;
    try {
      keepArgvAsTyped(cli);
      // cac's own checks, so a mistyped command is explained before --nest is looked up.
      cli.matchedCommand?.checkUnknownOptions();
      cli.matchedCommand?.checkOptionValue();
      cli.matchedCommand?.checkRequiredArgs();
      cli.matchedCommand?.checkUnusedArgs();
      // `catalog refresh` reads its own --nest; every other command with it runs from the Nest's
      // top.
      const nest: unknown = cli.options.nest;
      if (
        nest !== undefined &&
        commandName !== "catalog" &&
        cli.matchedCommand?.hasOption("nest")
      ) {
        if (!(await deps.enterNest(String(nest)))) {
          deps.setExitCode(1);
          return undefined;
        }
      }
      result = await runMatchedCommand(...args);
    } catch (error) {
      if (!isUsageError(error)) throw error;
      // The other commands under the same first word, such as `create project` for --template.
      const [verb] = commandName?.split(" ") ?? [];
      const takenBy = (option: string) =>
        cli.commands
          .filter((other) => other !== cli.matchedCommand && other.name.startsWith(`${verb} `))
          .filter((other) => other.hasOption(option))
          .map((other) => other.name);
      deps.printError(danger(usageErrorMessage(error.message, commandName, cli.rawArgs, takenBy)));
      deps.setExitCode(1);
      return undefined;
    }

    if (commandName !== "setup") {
      deps.finishHumanOutput();
    }
    return result;
  };

  cli.addEventListener("command:*", (event) => {
    if (cli.options.help || cli.options.version) return;
    const unknown = event instanceof CustomEvent ? String(event.detail) : String(cli.args[0] ?? "");
    // `nido help` means `nido --help`, and `nido help <command>` means `nido <command> --help`,
    // with every word of the command, so `nido help create page` shows the Page's help.
    if (unknown === "help") {
      const [, ...topic] = cli.args.map(String);
      if (topic.length && topic[0] !== "help") cli.parse(["bun", "nido", ...topic, "--help"]);
      else cli.outputHelp();
      return;
    }
    deps.printError(
      danger(unknownCommandMessage(unknown, cli.args.map(String), COMMAND_NAMES, OLD_NAMES)),
    );
    deps.setExitCode(1);
  });

  const parse = cli.parse.bind(cli);
  cli.parse = (argv?: string[], options?: { run?: boolean }) => {
    try {
      const normalizedArgv = routeCreateKind(argv ?? process.argv);
      const requestedColor = colorModeFromArgv(normalizedArgv);
      if (requestedColor !== undefined && !isCliColorMode(requestedColor)) {
        configureCliColor("auto");
        deps.printError(
          danger(`Invalid --color value "${String(requestedColor)}". Use auto, always, or never.`),
        );
        deps.setExitCode(1);
        return { args: [], options: { color: requestedColor } };
      }
      configureCliColor(requestedColor ?? "auto");
      return parse(normalizedArgv, options);
    } catch (error) {
      if (options?.run === false) throw error;

      const message = error instanceof Error ? error.message : String(error);
      deps.printError(danger(humanizeCliError(message)));
      deps.setExitCode(1);
      if (cli.matchedCommandName) cli.outputHelp();

      return { args: cli.args, options: cli.options };
    }
  };

  return cli;
}
