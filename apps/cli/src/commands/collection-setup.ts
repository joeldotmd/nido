// A folder path selects a Collection. A file path selects the fields defined on that page.
// Before renaming or deleting a field, count the items that would change and require `--yes`
// if any do.

import { stat } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";
import {
  anyOf,
  buildIdMap,
  changeCollection,
  changePageField,
  ensureItemId,
  FIELD_TYPES,
  itemsChangedBy,
  readPageFieldsAt,
  refreshNestCatalog,
  updateCollectionBlocks,
  VIEW_LAYOUTS,
  type CollectionChange,
  type CollectionChangeOutcome,
  type FieldChoiceInput,
  type HiddenRules,
  type PageFieldChange,
  type PageFieldChangeOutcome,
  type SkippedItem,
} from "@nido/core";
import { turnsIn } from "../nest-turn.js";
import { command, danger, secondary, successStrong, warning } from "../ui/style.js";
import { relativeNestPath, requireNestRoot } from "./content-catalog.js";
import { contentView, warnOnStderr } from "./content-view.js";
import { readErrorMessage, readErrorReason } from "./content-read.js";
import { frontmatterRefusalReason, notAFieldReason, oneLine, TYPE_LABELS } from "./fields.js";
import { LAYOUT_LABELS, listedPath, messagePath } from "./items.js";

export type SetupCommandDeps = {
  /** Resolve input paths and display item paths relative to this folder. */
  cwd: string;
  /** Use the same hidden-file settings as `nido list`. If omitted, Core uses its defaults. */
  hidden?: (nestRoot: string) => Promise<HiddenRules>;
  print(line: string): void;
  printError(line: string): void;
  /**
   * Update Collection blocks on other pages after a view changes. Defaults to Core's
   * `updateCollectionBlocks`.
   */
  updateBlocks?: typeof updateCollectionBlocks;
};

/** What a setting is: one of a page's or a Collection's fields, or one of a Collection's views. */
export type SettingKind = "field" | "view";

export const SETTING_KINDS: readonly SettingKind[] = ["field", "view"];

/** The flags supply In progress and Done choices. Positional choices go in To do. */
export type FieldGroups = { inProgress?: readonly string[]; done?: readonly string[] };

export type ViewOptions = {
  group?: string;
  sort?: string;
  descending?: boolean;
  show?: readonly string[];
};

const CHOICE_TYPES = new Set(["single-choice", "multi-choice", "status"]);

type Outcome = CollectionChangeOutcome | PageFieldChangeOutcome;
type Refusal = Extract<Outcome, { status: "refused" }>;

/** `count` items, as "1 item" or "2 items". */
const items = (count: number) => `${count} ${count === 1 ? "item" : "items"}`;

/** " and in 1 page that shows it", for the blocks a view's change updated; "" for none. */
function andPages(updated: number, preposition: string): string {
  if (updated === 0) return "";
  const pages = updated === 1 ? "1 page that shows it" : `${updated} pages that show it`;
  return ` and ${preposition} ${pages}`;
}

/** A change to make, and what to say about it. */
type Setting = {
  inputPath: string;
  kind: SettingKind;
  name: string;
  /** "create the field `x` in `Tasks`", for the line that says why it didn't. */
  unable: string;
};

/** Resolve the path and read the current page revision before making changes. */
async function target(nestRoot: string, inputPath: string, deps: SetupCommandDeps) {
  const path = relativeNestPath(nestRoot, inputPath, deps.cwd);
  const read = await readPageFieldsAt(nestRoot, path);
  const isFolder = (await stat(resolve(nestRoot, path))).isDirectory();
  const hidden = deps.hidden ? { hidden: await deps.hidden(nestRoot) } : {};
  return { path, revision: read.revision, fields: read.fields, isFolder, hidden };
}

const collectionFieldReason = (name: string) =>
  `\`${oneLine(name)}\` belongs to the Collection. Change the field on the Collection.`;

/** Quote a command argument when a shell would split or change it. */
function shellArgument(text: string): string {
  if (/^[\w./:@%+=,-]+$/u.test(text)) return text;
  return /["$`\\!]/u.test(text) ? `'${text.replaceAll("'", "'\\''")}'` : `"${text}"`;
}

function unsetCommand(path: string, field: string): string {
  // After `--`, a name that starts with a dash isn't read as a flag.
  const dash = path.startsWith("-") || field.startsWith("-") ? "-- " : "";
  return `\`${command(`nido unset ${dash}${shellArgument(path)} ${shellArgument(field)}`)}\``;
}

/**
 * Change a folder's Collection. If only the `nido:` block is missing, add it with the page ID and
 * retry the change. If the file is read-only or in a Git repository, return the original refusal.
 */
async function changeFolder(
  nestRoot: string,
  path: string,
  request: { revision: string; change: CollectionChange },
  hidden: { hidden?: HiddenRules },
): Promise<CollectionChangeOutcome> {
  const outcome = await changeCollection(nestRoot, path, request, hidden);
  if (outcome.status !== "refused" || outcome.reason !== "no-nido-block") return outcome;
  const idMap = await buildIdMap(nestRoot, { fresh: true });
  const { store } = await ensureItemId(nestRoot, path, { idMap, moveIntoFile: true });
  if (store !== "frontmatter") return outcome;
  const { revision } = await readPageFieldsAt(nestRoot, path);
  const saved = await changeCollection(nestRoot, path, { ...request, revision }, hidden);
  // Record the page's new ID. The catalog also catches up by itself, so a failure isn't the change's.
  await refreshNestCatalog(nestRoot, { source: "nido-operation" }).catch(() => null);
  return saved;
}

/** Why a change was refused, as the end of an "Unable to …" sentence. */
function refusalReason(
  setting: Setting,
  refusal: Refusal,
  to: string | null,
  isFolder: boolean,
): string {
  const name = oneLine(setting.name);
  if (refusal.reason === "bad-view") {
    return refusal.issues.map((issue) => oneLine(issue.message)).join(" ");
  }
  switch (refusal.reason) {
    case "not-a-field":
      return notAFieldReason(to ?? setting.name);
    case "bad-name":
      return setting.kind === "view"
        ? "a view's name can't be blank or have a comma, a double quote or `-->`."
        : "a field's name can't be blank or have a line break.";
    case "name-taken":
      if (to === null) return `it already has a field named \`${name}\`.`;
      return setting.kind === "view"
        ? `it already has a view named \`${oneLine(to)}\`.`
        : `a field or an item's value already has the name \`${oneLine(to)}\`.`;
    case "no-such-field":
      return `it has no field named \`${name}\`.`;
    case "no-such-view":
      return `it has no view named \`${name}\`.`;
    case "collection-field":
      return collectionFieldReason(setting.name);
    case "choices":
      return "each choice needs a name, given once.";
    case "not-a-page-folder":
      return "it isn't a page with pages inside it.";
    case "no-nido-block":
      if (isFolder) {
        return "the required `nido:` block can't be added to `page.md` because the file is read-only or in a Git repository.";
      }
      return `it has no \`nido:\` block to keep its ${setting.kind}s in.`;
    case "collection-unreadable":
      return "the folder's `page.md` can't be read in full, so its fields aren't known.";
    case "bad-change":
    case "no-such-choice":
    case "unreadable-choice":
    case "view-order":
      return "this change can't be made.";
    default:
      return frontmatterRefusalReason(refusal.reason);
  }
}

/** Why a change didn't save, as the end of an "Unable to …" sentence. */
function unsavedReason(
  setting: Setting,
  outcome: Exclude<Outcome, { status: "saved" | "items-read-only" }>,
  to: string | null,
  isFolder: boolean,
): string {
  switch (outcome.status) {
    case "send-start-text":
    case "start-text-mismatch":
    case "field-changed":
    case "changed-again":
      return "the page changed while it was being saved. Run the command again.";
    case "read-only":
      return "the file is read-only.";
    case "not-permitted":
      return "the system didn't allow the change.";
    // Core answers this only when a choice is deleted, which no command here does.
    case "items-have-choice":
      return "this change can't be made.";
    case "refused":
      return refusalReason(setting, outcome, to, isFolder);
  }
}

/** Why an item couldn't be rewritten, for its yellow line. */
function skippedReason(reason: SkippedItem["reason"]): string {
  switch (reason) {
    case "read-only":
      return "the file is read-only.";
    case "not-permitted":
      return "the system didn't allow the change.";
    case "changed-again":
      return "it kept changing while it was being saved.";
    case "failed":
    case "has-choice":
      return "it couldn't be written.";
    default:
      return frontmatterRefusalReason(reason);
  }
}

/**
 * Makes `change` on the Collection at a folder's path, or the page at a file's, and prints what
 * happened. `said` is the success line's start, such as "Renamed the field `a` to `b` in `Tasks`".
 */
async function changeSetting(
  setting: Setting,
  change: CollectionChange,
  deps: SetupCommandDeps,
  options: { to?: string; yes?: boolean; said: (outcome: { view: string | null }) => string },
): Promise<boolean> {
  const to = options.to ?? null;
  const unable = (reason: string) =>
    deps.printError(danger(`Unable to ${setting.unable}: ${reason}`));
  try {
    const nestRoot = await requireNestRoot(deps.cwd);
    const inTurn = turnsIn({ nestRoot, doing: setting.unable, printError: deps.printError });
    // Keep the Collection, its items, and the blocks that list its views in one turn so nothing
    // moves between updates.
    return await inTurn({ kind: "together" }, async () => {
      const { path, revision, fields, isFolder, hidden } = await target(
        nestRoot,
        setting.inputPath,
        deps,
      );
      // Paths print from the folder the command runs in, so they can be typed back.
      const pathOf = (nestPath: string) =>
        relative(deps.cwd, resolve(nestRoot, nestPath)).split(sep).join("/") || ".";
      let outcome: Outcome;
      let changed: string[] = [];
      if (change.kind === "field" && !isFolder) {
        outcome = await changePageField(nestRoot, path, { revision, change: change.change });
      } else {
        if (change.kind === "field") {
          // Skip confirmation if Core rejects the change. The save below reports the reason.
          const affected = await itemsChangedBy(nestRoot, path, change.change, hidden);
          if (affected.status === "items") changed = affected.paths;
          if (changed.length > 0 && !options.yes) {
            unable(
              `this change affects ${items(changed.length)}. Run the command again with \`${command("--yes")}\` to confirm.`,
            );
            return false;
          }
        }
        outcome = await changeFolder(nestRoot, path, { revision, change }, hidden);
      }
      if (outcome.status === "items-read-only") {
        unable("these items are read-only:");
        for (const item of outcome.paths) deps.printError(danger(`  ${listedPath(pathOf(item))}`));
        return false;
      }
      if (outcome.status !== "saved") {
        // A field inherited from the Collection can appear on the page without a local definition.
        const fromCollection =
          outcome.status === "refused" &&
          outcome.reason === "no-such-field" &&
          fields.some((field) => field.name === setting.name && field.definition !== null);
        unable(
          fromCollection
            ? collectionFieldReason(setting.name)
            : unsavedReason(setting, outcome, to, isFolder),
        );
        return false;
      }
      const skipped = "skipped" in outcome ? outcome.skipped : [];
      const rewritten = changed.filter(
        (item) => !skipped.some((skip) => skip.path === item),
      ).length;
      const view = "view" in outcome ? outcome.view : null;
      const andItems = rewritten > 0 ? ` and ${items(rewritten)}` : "";
      // Update references on other pages only after the Collection has saved.
      const viewChange = "blocks" in outcome ? outcome.blocks : null;
      const blocks =
        viewChange === null
          ? null
          : await (deps.updateBlocks ?? updateCollectionBlocks)(nestRoot, path, viewChange);
      const andBlocks = andPages(blocks?.updated.length ?? 0, to === null ? "from" : "in");
      deps.print(`${options.said({ view })}${andItems}${andBlocks}.`);
      for (const issue of outcome.issues) deps.printError(warning(oneLine(issue.message)));
      const field = oneLine(setting.name);
      for (const item of skipped) {
        const path = pathOf(item.path);
        // The item may not have the field at all, so this isn't a failure.
        if (item.reason === "unreadable") {
          const then =
            to === null
              ? `run ${unsetCommand(path, field)} if it has \`${field}\`.`
              : "run the same command again.";
          deps.printError(
            warning(
              `The frontmatter in ${messagePath(path)} couldn't be read. Fix the frontmatter, then ${then}`,
            ),
          );
          continue;
        }
        const finish =
          to === null
            ? `Run ${unsetCommand(path, field)} to clear it.`
            : "Run the same command again to finish.";
        deps.printError(
          warning(
            `${messagePath(path)} still has \`${field}\`: ${skippedReason(item.reason)} ${finish}`,
          ),
        );
      }
      if (blocks !== null && !blocks.checked) {
        deps.printError(
          warning(
            `Unable to check other pages for Collection blocks that list \`${field}\`. Those blocks may show \`${field}\` as a missing view.`,
          ),
        );
      }
      for (const page of blocks?.skipped ?? []) {
        const finish =
          to === null
            ? `Remove \`${field}\` from the Collection block.`
            : `Replace \`${field}\` with \`${oneLine(to)}\` in the Collection block.`;
        deps.printError(
          warning(
            `${messagePath(pathOf(page.path))} still lists the view \`${field}\`: ${skippedReason(page.reason)} ${finish}`,
          ),
        );
      }
      // An unchecked item triggers a warning. Fail only if a field or view reference is known to be
      // out of date.
      return (
        skipped.every((item) => item.reason === "unreadable") && (blocks?.skipped.length ?? 0) === 0
      );
    });
  } catch (error) {
    const reason = readErrorReason(error);
    if (reason === null) deps.printError(danger(readErrorMessage(error, setting.inputPath)));
    else unable(`${reason}.`);
    return false;
  }
}

/** The choices typed for a field of `type`, or why they can't be its choices. */
function typedChoices(
  type: string,
  choices: readonly string[],
  groups: FieldGroups,
): { choices: FieldChoiceInput[] | undefined } | { problem: string } {
  const inProgress = groups.inProgress ?? [];
  const done = groups.done ?? [];
  if (type !== "status" && inProgress.length + done.length > 0) {
    return { problem: "only a Status field has groups." };
  }
  if (!CHOICE_TYPES.has(type)) {
    if (choices.length === 0) return { choices: undefined };
    const label = FIELD_TYPES.find((known) => known === type);
    return { problem: `${label ? TYPE_LABELS[label] : type} fields don't support choices.` };
  }
  if (type !== "status") {
    return { choices: choices.length === 0 ? undefined : choices.map((name) => ({ name })) };
  }
  const inGroup =
    (group: NonNullable<FieldChoiceInput["group"]>) =>
    (name: string): FieldChoiceInput => ({ name, group });
  const statuses = [
    ...choices.map(inGroup("to-do")),
    ...inProgress.map(inGroup("in-progress")),
    ...done.map(inGroup("done")),
  ];
  return { choices: statuses.length === 0 ? undefined : statuses };
}

/**
 * `nido create field <path> <name> <type> [choice...]`: adds a field to the Collection at a
 * folder's path, or to the page at a file's. A status's choices go in To do, beside the ones given
 * for In progress and Done.
 */
export async function runCreateField(
  inputPath: string,
  name: string,
  typed: string,
  choices: readonly string[],
  groups: FieldGroups,
  deps: SetupCommandDeps,
): Promise<boolean> {
  const setting: Setting = {
    inputPath,
    kind: "field",
    name,
    unable: `create the field \`${oneLine(name)}\` in ${messagePath(inputPath)}`,
  };
  const type = FIELD_TYPES.find((known) => known === typed);
  if (type === undefined) {
    deps.printError(
      danger(
        `Unable to ${setting.unable}: \`${oneLine(typed)}\` isn't a type of field. Use ${anyOf(FIELD_TYPES)}.`,
      ),
    );
    return false;
  }
  const made = typedChoices(type, choices, groups);
  if ("problem" in made) {
    deps.printError(danger(`Unable to ${setting.unable}: ${made.problem}`));
    return false;
  }
  const change: PageFieldChange = {
    kind: "add",
    name,
    type,
    ...(made.choices && { choices: made.choices }),
  };
  return changeSetting(setting, { kind: "field", change }, deps, {
    said: () =>
      `${successStrong("Created")} the field \`${oneLine(name)}\` ${secondary(`(${TYPE_LABELS[type]})`)} in ${messagePath(inputPath)}`,
  });
}

/** `nido create view <path> <name> <layout>`: adds a view to the Collection at a folder's path. */
export async function runCreateView(
  inputPath: string,
  name: string,
  typed: string,
  options: ViewOptions,
  deps: SetupCommandDeps,
): Promise<boolean> {
  const setting: Setting = {
    inputPath,
    kind: "view",
    name,
    unable: `create the view \`${oneLine(name)}\` in ${messagePath(inputPath)}`,
  };
  const layout = VIEW_LAYOUTS.find((known) => known === typed);
  if (layout === undefined) {
    deps.printError(
      danger(
        `Unable to ${setting.unable}: \`${oneLine(typed)}\` isn't a layout. Use ${anyOf(VIEW_LAYOUTS)}.`,
      ),
    );
    return false;
  }
  if (options.descending && options.sort === undefined) {
    deps.printError(danger(`Unable to ${setting.unable}: \`--descending\` needs \`--sort\`.`));
    return false;
  }
  const order = options.descending ? "descending" : "ascending";
  const change: CollectionChange = {
    kind: "add-view",
    view: {
      name,
      layout,
      ...(options.group !== undefined && { group: options.group }),
      ...(options.sort !== undefined && { sort: [{ field: options.sort, order }] }),
      ...(options.show !== undefined && options.show.length > 0 && { show: [...options.show] }),
    },
  };
  return changeSetting(setting, change, deps, {
    said: ({ view }) =>
      `${successStrong("Created")} the view \`${oneLine(view ?? name)}\` ${secondary(`(${LAYOUT_LABELS[layout]})`)} in ${messagePath(inputPath)}`,
  });
}

/** `nido rename <field|view> <path> <name> <to>`. */
export async function runRenameSetting(
  kind: SettingKind,
  inputPath: string,
  name: string,
  to: string,
  options: { yes?: boolean },
  deps: SetupCommandDeps,
): Promise<boolean> {
  const setting: Setting = {
    inputPath,
    kind,
    name,
    unable: `rename the ${kind} \`${oneLine(name)}\` in ${messagePath(inputPath)}`,
  };
  const change: CollectionChange =
    kind === "view"
      ? { kind: "rename-view", name, to }
      : { kind: "field", change: { kind: "rename", name, to } };
  return changeSetting(setting, change, deps, {
    to,
    ...(options.yes !== undefined && { yes: options.yes }),
    said: () =>
      `${successStrong("Renamed")} the ${kind} \`${oneLine(name)}\` to \`${oneLine(to)}\` in ${messagePath(inputPath)}`,
  });
}

/** `nido delete <field|view> <path> <name>`. */
export async function runDeleteSetting(
  kind: SettingKind,
  inputPath: string,
  name: string,
  options: { yes?: boolean },
  deps: SetupCommandDeps,
): Promise<boolean> {
  const setting: Setting = {
    inputPath,
    kind,
    name,
    unable: `delete the ${kind} \`${oneLine(name)}\` from ${messagePath(inputPath)}`,
  };
  const change: CollectionChange =
    kind === "view"
      ? { kind: "remove-view", name }
      : { kind: "field", change: { kind: "remove", name } };
  return changeSetting(setting, change, deps, {
    ...(options.yes !== undefined && { yes: options.yes }),
    said: () =>
      `${successStrong("Deleted")} the ${kind} \`${oneLine(name)}\` from ${messagePath(inputPath)}`,
  });
}

const terminal = (): SetupCommandDeps => ({
  cwd: process.cwd(),
  hidden: async (nestRoot) => (await contentView(nestRoot, {}, process.env, warnOnStderr())).hidden,
  print: (line) => console.log(line),
  printError: (line) => console.error(line),
});

/** Runs one of this file's commands in the terminal, exiting 1 when it fails. */
export async function inTerminal(run: (deps: SetupCommandDeps) => Promise<boolean>): Promise<void> {
  if (!(await run(terminal()))) process.exitCode = 1;
}
