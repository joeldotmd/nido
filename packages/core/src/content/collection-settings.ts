// Save Collection fields and views under `nido.collection` in the folder's page.
// Edit only the affected lines so other settings and comments stay intact.
//
// Renaming or removing a field also updates views and item values. When a field
// is removed, items that define it themselves keep their values. Renaming or
// deleting a choice updates views and item values. Ask for confirmation before
// deleting a choice that items still use.
//
// Ask before writing any files if an affected item is read-only. Save the
// Collection first, then report any items we couldn't update. Retrying a
// rename updates the items that still use the old name.

import { isDeepStrictEqual } from "node:util";
import { posix, relative, resolve, sep } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { resolveSafeContentMutationTarget } from "./mutation-safety.js";
import { decodeText } from "./read.js";
import { isPlainObject } from "../settings/settings-evaluate.js";
import { isChatsOwnField } from "./fields/chat-fields.js";
import { readCollection, type Collection } from "./fields/collection.js";
import {
  FILTER_OPS,
  groupedBy,
  VIEW_LAYOUTS,
  viewNameProblem,
  type CollectionView,
  type FilterCondition,
  type FilterGroup,
  type FilterOp,
  type ViewSort,
} from "./fields/collection-views.js";
import { unreadRest } from "./fields/read-limit.js";
import {
  choiceName,
  choiceTypes,
  isField,
  type FieldIssue,
  type FieldType,
} from "./fields/field-definitions.js";
import { Spelling, type Frontmatter } from "./fields/spelling.js";
import { createId } from "../utils/id.js";
import { withReplacedMarkdownId } from "./markdown-id-write.js";
import {
  editFrontmatter,
  type FrontmatterEdit,
  type FrontmatterEditRefusal,
  type NidoPath,
} from "./frontmatter-edit.js";
import {
  changedSinceBy,
  frontmatterOf,
  NO_FRONTMATTER,
  type StartedFrom,
} from "./page-field-save.js";
import {
  choiceAt,
  choiceValueEdits,
  definitionEdits,
  goodName,
  isFieldChange,
  namesEdits,
  typeOf,
  writtenChoiceNames,
  type PageFieldChange,
  type PageFieldChangeRefusal,
  type UnreadableChoice,
} from "./page-own-fields.js";
import {
  rewritePageFile,
  type PageFileSystem,
  type PageRewrite,
  type PageWriteFailure,
} from "./page-edit/page-file-save.js";
import type { PageSaveFile } from "./page-merge/page-save.js";
import { listContentWithHidden, type ListContentOptions } from "./traversal.js";
import type { HiddenRules } from "./hidden-rules.js";
import { isReadOnlyMode } from "../filesystem/replace-file.js";
import type { BlockViewsChange } from "./collection-block.js";
import { withCollectionBlocks } from "./collection-blocks.js";

/** Write only the settings supplied for the new view. */
export type CollectionViewInput = Pick<CollectionView, "name" | "layout"> &
  Omit<ViewSettings, "layout">;

/**
 * Omitted settings normally stay unchanged. Use `null` to clear `filter`, `group` or `date`, and
 * `[]` to clear `sort`, `hiddenGroups`, `show` or `dates`. To restore defaults, set `checkbox` to
 * false or `picture` to true. Changing the grouping field clears `hiddenGroups` unless the edit
 * supplies a new list.
 */
export type ViewSettings = Partial<
  Pick<
    CollectionView,
    "layout" | "filter" | "sort" | "group" | "hiddenGroups" | "show" | "checkbox" | "dates"
  >
> & { date?: string | null; picture?: boolean };

export type CollectionChange =
  /** If the name is taken, try adding “ (2)”, then “ (3)” and so on. */
  | { kind: "add-view"; view: CollectionViewInput }
  | { kind: "rename-view"; name: string; to: string }
  | { kind: "remove-view"; name: string }
  /** List each readable view exactly once in the new order. */
  | { kind: "order-views"; names: string[] }
  | { kind: "view"; name: string; settings: ViewSettings }
  /** Collection fields support the same edits as page fields. */
  | { kind: "field"; change: PageFieldChange };

export type CollectionChangeRequest = StartedFrom & {
  change: CollectionChange;
  /** Save read-only files too. They stay read-only. */
  writeAnyway?: boolean;
  /** Set `removeFromItems` to confirm removal from the listed items. */
  removeFromItems?: boolean;
};

/**
 * Reasons for refusing a change, in addition to those for a field change. Every change requires a
 * page folder. The view must exist for edits. Its name must be nonempty and on one line, with no
 * comma, double quote or `-->`, and a rename must not use the name of another view. A new order
 * must include each readable view exactly once.
 * Core returns `collection-unreadable` if the YAML alias limit would leave
 * more of the Collection unread or prevent Core from checking the view settings.
 */
export type CollectionChangeRefusal =
  PageFieldChangeRefusal | "not-a-page-folder" | "no-such-view" | "view-order";

/**
 * List items we couldn't update, including those whose frontmatter we couldn't read to check for
 * the field.
 */
export type SkippedItem = {
  path: string;
  /**
   * `has-choice` means the item started using the choice after Core checked which items would
   * change.
   */
  reason: FrontmatterEditRefusal | PageWriteFailure["status"] | "has-choice" | "failed";
};

export type CollectionChangeOutcome =
  | {
      status: "saved";
      /** The updated text of the Collection page. */
      text: string;
      revision: string;
      /** Issues with the edited view or field, plus any warning about the read limit. */
      issues: FieldIssue[];
      /** The name assigned to a new view, including any suffix, or null for other edits. */
      view: string | null;
      /**
       * List items we couldn't update, including those whose frontmatter we couldn't read to check
       * for the field.
       */
      skipped: SkippedItem[];
      /**
       * The Collection page already includes the marker edits. Once the write
       * finishes, pass this change to updateCollectionBlocks for the other pages.
       * Null unless a view was renamed or removed.
       */
      blocks: BlockViewsChange | null;
    }
  | { status: "send-start-text" }
  | { status: "start-text-mismatch" }
  /** The view or field changed since the request's revision. */
  | { status: "field-changed" }
  | { status: "refused"; reason: CollectionChangeRefusal }
  /** A choice in the field's definition can't be read, and the change would lose it. */
  | { status: "refused"; reason: "unreadable-choice"; entry: UnreadableChoice }
  /** The view reader rejected a setting, such as a reference to an unknown field. */
  | { status: "refused"; reason: "bad-view"; issues: FieldIssue[] }
  /**
   * No files changed because some affected items are read-only. Retry with `writeAnyway` to update
   * those items without changing their permissions.
   */
  | { status: "items-read-only"; paths: string[] }
  /**
   * These items still use the choice. No files changed. Retry with
   * `removeFromItems: true` to remove the choice from them too.
   */
  | { status: "items-have-choice"; paths: string[] }
  | PageWriteFailure;

export type CollectionChangeOptions = {
  platform?: NodeJS.Platform;
  fs?: PageFileSystem & NonNullable<ListContentOptions["fs"]>;
  /** Use the same hidden-file rules as the page listing unless the caller supplies others. */
  hidden?: HiddenRules;
  /**
   * Run each item's read and write together. Callers can use the file path to queue writes to the
   * same item. By default, each write starts immediately.
   */
  runItemWrite?: <Result>(path: string, write: () => Promise<Result>) => Promise<Result>;
};

const VIEWS = ["collection", "views"];
const FIELDS = ["collection", "fields"];
const HIDDEN_GROUPS = "hidden-groups";

const isText = (value: unknown) => typeof value === "string";
const isTexts = (value: unknown) => Array.isArray(value) && value.every(isText);
const isOneOf = (values: readonly string[], value: unknown) =>
  values.some((known) => known === value);

function isCondition(part: unknown): boolean {
  if (!isPlainObject(part) || !isText(part.field) || !isOneOf(FILTER_OPS, part.op)) return false;
  const { value } = part;
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

function isFilter(filter: unknown): boolean {
  if (!isPlainObject(filter) || (filter.match !== "all" && filter.match !== "any")) return false;
  const { parts } = filter;
  return (
    Array.isArray(parts) &&
    parts.every((part: unknown) =>
      isPlainObject(part) && "match" in part ? isFilter(part) : isCondition(part),
    )
  );
}

const isSort = (sort: unknown) =>
  Array.isArray(sort) &&
  sort.every(
    (each: unknown) =>
      isPlainObject(each) &&
      isText(each.field) &&
      (each.order === "ascending" || each.order === "descending"),
  );

/** Check the structure of the supplied view settings. */
function areSettings(settings: unknown): boolean {
  if (!isPlainObject(settings)) return false;
  const { layout, filter, sort, group, hiddenGroups, show, checkbox, date, dates, picture } =
    settings;
  return (
    (layout === undefined || isOneOf(VIEW_LAYOUTS, layout)) &&
    (filter === undefined || filter === null || isFilter(filter)) &&
    (sort === undefined || isSort(sort)) &&
    (group === undefined || group === null || isText(group)) &&
    (hiddenGroups === undefined ||
      (Array.isArray(hiddenGroups) &&
        hiddenGroups.every((value: unknown) => value === null || isText(value)))) &&
    (show === undefined || isTexts(show)) &&
    (checkbox === undefined || typeof checkbox === "boolean") &&
    (date === undefined || date === null || isText(date)) &&
    (dates === undefined || isTexts(dates)) &&
    (picture === undefined || typeof picture === "boolean")
  );
}

/** Check the structure of a change received from outside Core. */
function isChange(change: unknown): boolean {
  if (!isPlainObject(change)) return false;
  switch (change.kind) {
    case "add-view": {
      const { view } = change;
      return (
        isPlainObject(view) &&
        isText(view.name) &&
        isOneOf(VIEW_LAYOUTS, view.layout) &&
        areSettings(view)
      );
    }
    case "rename-view":
      return isText(change.name) && isText(change.to);
    case "remove-view":
      return isText(change.name);
    case "order-views":
      return isTexts(change.names);
    case "view":
      return isText(change.name) && areSettings(change.settings);
    case "field":
      return isFieldChange(change.change);
    default:
      return false;
  }
}

/** A filter as it's written: `{all: [{field: due, is: today}]}`. */
function writtenFilter(group: FilterGroup): Record<string, unknown> {
  const parts = group.parts.map((part: FilterCondition | FilterGroup) =>
    "match" in part ? writtenFilter(part) : { field: part.field, [part.op]: part.value },
  );
  return { [group.match]: parts };
}

/**
 * Return settings in the order a new view is written. An undefined output value removes the
 * setting.
 */
function writtenSettings(settings: ViewSettings): [string, unknown][] {
  const written: [string, unknown][] = [];
  const { layout, group, hiddenGroups, filter, sort, show, checkbox, date, dates, picture } =
    settings;
  if (layout !== undefined) written.push(["layout", layout]);
  if (group !== undefined) written.push(["group", group ?? undefined]);
  if (hiddenGroups !== undefined) {
    // Text that is blank is no value, as in an item.
    const hidden = [...new Set(hiddenGroups.map(choiceName))];
    written.push([HIDDEN_GROUPS, hidden.length > 0 ? hidden : undefined]);
  }
  if (filter !== undefined)
    written.push(["filter", filter === null ? undefined : writtenFilter(filter)]);
  if (sort !== undefined) {
    const sorts = sort.map((each: ViewSort) => ({ field: each.field, order: each.order }));
    written.push(["sort", sorts.length > 0 ? sorts : undefined]);
  }
  if (show !== undefined) written.push(["show", show.length > 0 ? [...show] : undefined]);
  if (checkbox !== undefined) written.push(["checkbox", checkbox || undefined]);
  if (date !== undefined) written.push(["date", date ?? undefined]);
  if (dates !== undefined) written.push(["dates", dates.length > 0 ? [...dates] : undefined]);
  if (picture !== undefined) written.push(["picture", picture ? undefined : false]);
  return written;
}

/** Keep the original spelling of numbers alongside the parsed frontmatter. */
interface Written {
  data: Record<string, unknown>;
  frontmatter: Frontmatter;
  spelling: Spelling;
}

/** Return empty frontmatter on a read error. The writer will refuse the edit. */
function writtenIn(text: string): Written {
  const frontmatter = frontmatterOf(text) ?? NO_FRONTMATTER;
  const data = isPlainObject(frontmatter.data) ? frontmatter.data : {};
  return { data, frontmatter, spelling: new Spelling(frontmatter) };
}

/** The value at `path` under `nido:`, or undefined. */
function nidoAt(data: Record<string, unknown>, path: readonly string[]): unknown {
  let value: unknown = data.nido;
  for (const key of path) {
    if (!isPlainObject(value) || !Object.hasOwn(value, key)) return undefined;
    value = value[key];
  }
  return value;
}

/** Keep the original view and its parsed name, or null if the name is unreadable. */
interface WrittenView {
  view: unknown;
  name: string | null;
}

/** The views as written, readable or not. */
function writtenViews({ data, spelling }: Written): WrittenView[] {
  const views = nidoAt(data, VIEWS);
  if (!Array.isArray(views)) return [];
  return views.map((view: unknown) => ({
    view,
    name: isPlainObject(view) ? (choiceName(spelling.text(view, "name"))?.trim() ?? null) : null,
  }));
}

/** Match numeric field names such as `2026` even when YAML reads them as numbers. */
const isNamed = (value: unknown, field: string) => choiceName(value) === field;

/**
 * Prefer the first matching view with a readable layout, as the view reader does. Otherwise use the
 * first matching name. Return -1 if none match.
 */
function viewIndex(views: readonly WrittenView[], name: string): number {
  const named = views.flatMap((each, at) => (each.name === name ? [at] : []));
  const read = named.find((at) => {
    const view = views[at]?.view;
    return isPlainObject(view) && isOneOf(VIEW_LAYOUTS, view.layout);
  });
  return read ?? named[0] ?? -1;
}

/** Return the first available name, trying `name`, `name (2)`, `name (3)` and so on. */
function freeName(views: readonly WrittenView[], name: string): string {
  const taken = new Set(views.map((each) => each.name));
  let free = name;
  for (let count = 2; taken.has(free); count++) free = `${name} (${count})`;
  return free;
}

/** A filter condition and its path within the view. */
type WrittenCondition = { path: NidoPath; part: Record<string, unknown> };

/** Return the filter conditions that use this field and their paths, in file order. */
function conditionsOn(
  filter: unknown,
  field: string,
  path: NidoPath = ["filter"],
): WrittenCondition[] {
  if (!isPlainObject(filter)) return [];
  const found: WrittenCondition[] = [];
  for (const match of ["all", "any"]) {
    const parts = filter[match];
    if (!Array.isArray(parts)) continue;
    parts.forEach((part: unknown, at) => {
      const partPath = [...path, match, at];
      if (isPlainObject(part) && isNamed(part.field, field)) found.push({ path: partPath, part });
      else found.push(...conditionsOn(part, field, partPath));
    });
  }
  return found;
}

const pathKey = (path: NidoPath) => JSON.stringify(path);

/**
 * List the paths to remove in file order. Include groups that would become
 * empty because an empty group matches every item. Return null if the
 * entire filter should be removed.
 */
function withoutConditions(
  filter: unknown,
  conditions: ReadonlySet<string>,
  path: NidoPath = ["filter"],
): NidoPath[] | null {
  if (!isPlainObject(filter)) return [];
  const removed: NidoPath[] = [];
  let kept = 0;
  for (const match of ["all", "any"]) {
    const parts = filter[match];
    if (!Array.isArray(parts)) continue;
    parts.forEach((part: unknown, at) => {
      const partPath = [...path, match, at];
      const inside = conditions.has(pathKey(partPath))
        ? null
        : withoutConditions(part, conditions, partPath);
      if (inside !== null) kept += 1;
      removed.push(...(inside ?? [partPath]));
    });
  }
  return kept === 0 && removed.length > 0 ? null : removed;
}

/**
 * Update references to a renamed field throughout the view. If the field is removed, drop any
 * filter left with no conditions and clear the entire timeline pair if it used that field.
 */
function viewEdits(
  view: Record<string, unknown>,
  at: number,
  from: string,
  to: string | null,
): FrontmatterEdit[] {
  const settings: [string, unknown][] = [];
  const { show, sort, group, filter, date, dates } = view;
  if (Array.isArray(show)) {
    const next = show.flatMap((name: unknown) =>
      !isNamed(name, from) ? [name] : to === null ? [] : [to],
    );
    settings.push(["show", next.length > 0 ? next : undefined]);
  }
  if (Array.isArray(sort)) {
    const next = sort.flatMap((each: unknown) => {
      if (!isPlainObject(each) || !isNamed(each.field, from)) return [each];
      return to === null ? [] : [{ ...each, field: to }];
    });
    settings.push(["sort", next.length > 0 ? next : undefined]);
  }
  if (isNamed(group, from)) settings.push(["group", to ?? undefined]);
  if (isNamed(date, from)) settings.push(["date", to ?? undefined]);
  if (Array.isArray(dates) && dates.some((name: unknown) => isNamed(name, from))) {
    const next = dates.map((name: unknown) => (isNamed(name, from) ? to : name));
    settings.push(["dates", to === null ? undefined : next]);
  }
  const changed = settings.filter(([key, value]) => !isDeepStrictEqual(view[key], value));
  const edits = settingEdits(at, changed);
  const conditions = conditionsOn(filter, from).map((each) => each.path);
  if (to === null) return [...edits, ...conditionRemovals(filter, at, conditions)];
  const renamed = conditions.map((path): FrontmatterEdit => ({
    kind: "set-nido",
    path: [...VIEWS, at, ...path, "field"],
    value: to,
  }));
  return [...edits, ...renamed];
}

/** Remove the selected conditions and any filter groups left empty. */
function conditionRemovals(
  filter: unknown,
  at: number,
  conditions: readonly NidoPath[],
): FrontmatterEdit[] {
  if (conditions.length === 0) return [];
  const inView = (path: NidoPath) => [...VIEWS, at, ...path];
  const parts = withoutConditions(filter, new Set(conditions.map(pathKey)));
  // Work backwards so removing a condition leaves earlier indexes unchanged.
  return (parts ?? [["filter"]])
    .reverse()
    .map((path): FrontmatterEdit => ({ kind: "remove-nido", path: inView(path) }));
}

/**
 * Update filters that refer to this choice. If the view groups by this field,
 * update its hidden columns too. A null destination deletes the choice.
 */
function choiceViewEdits(
  view: Record<string, unknown>,
  at: number,
  spelling: Spelling,
  { field, choice, to }: ChoiceChange,
  isGrouped: boolean,
): FrontmatterEdit[] {
  const conditions = conditionsOn(view.filter, field).flatMap(({ path, part }) =>
    CHOICE_OPS.filter((op) => choiceAt(part, op, spelling) === choice).map((op) => ({ path, op })),
  );
  const paths = [...new Set(conditions.map((each) => each.path))];
  const edits =
    to === null
      ? conditionRemovals(view.filter, at, paths)
      : conditions.map(({ path, op }): FrontmatterEdit => ({
          kind: "set-nido",
          path: [...VIEWS, at, ...path, op],
          value: to,
        }));
  const hidden = view[HIDDEN_GROUPS];
  if (!isGrouped || !Array.isArray(hidden)) return edits;
  const names = hidden.map((_, place) => choiceAt(hidden, place, spelling));
  // Keep a visible column visible even if its new name was previously hidden.
  const [gone, next] = to !== null && !names.includes(choice) ? [to, null] : [choice, to];
  const changes = namesEdits(names, gone, next);
  if (changes.length === names.length && changes.every((each) => each.to === null)) {
    return [...edits, ...settingEdits(at, [[HIDDEN_GROUPS, undefined]])];
  }
  const inList = changes.map((each): FrontmatterEdit => {
    const path = [...VIEWS, at, HIDDEN_GROUPS, each.at];
    return each.to === null
      ? { kind: "remove-nido", path }
      : { kind: "set-nido", path, value: each.to };
  });
  return [...edits, ...inList];
}

/** The edits that set or take out each of a view's settings. */
const settingEdits = (at: number, settings: [string, unknown][]): FrontmatterEdit[] =>
  settings.map(([key, value]) =>
    value === undefined
      ? { kind: "remove-nido", path: [...VIEWS, at, key] }
      : { kind: "set-nido", path: [...VIEWS, at, key], value },
  );

/** Set `to` to the new choice name, or null to delete the choice. */
type ChoiceChange = { field: string; type: FieldType; choice: string; to: string | null };

/** Only these operators refer to individual choices. Leave status group names unchanged. */
const CHOICE_OPS: readonly FilterOp[] = ["is", "is-not", "has"];

type ItemChange = { rename: string; to: string } | { remove: string } | ChoiceChange;

/** Plan the Collection edit and any item updates that follow it. */
type Planned =
  | {
      edits: FrontmatterEdit[];
      /** Compare this part of the file if the revision has changed. */
      subject: (page: Written) => unknown;
      /** Report issues for this view or field. */
      issuesOf: { kind: "view" | "field"; name: string } | null;
      /** Does this change supply view settings that Core needs to validate? */
      givesSettings: boolean;
      /** Should we check whether this edit changed the grouping field before keeping hidden columns? */
      canRegroup?: boolean;
      view: string | null;
      items: ItemChange | null;
    }
  | { refused: CollectionChangeRefusal }
  | { unreadable: UnreadableChoice };

const viewSubject = (names: readonly string[]) => (page: Written) => {
  const views = writtenViews(page);
  return names.map((name) => views[viewIndex(views, name)]);
};

function planView(page: Written, change: Exclude<CollectionChange, { kind: "field" }>): Planned {
  const views = writtenViews(page);
  const nothing = { issuesOf: null, givesSettings: false, view: null, items: null };
  switch (change.kind) {
    case "add-view": {
      const name = change.view.name.trim();
      if (viewNameProblem(name) !== null) return { refused: "bad-name" };
      const free = freeName(views, name);
      const settings = writtenSettings(change.view).filter(
        ([key, each]) => key !== "layout" && each !== undefined,
      );
      const value = Object.fromEntries([
        ["name", free],
        ["layout", change.view.layout],
        ...settings,
      ]);
      return {
        ...nothing,
        edits: [{ kind: "add-nido-item", path: VIEWS, value }],
        subject: () => null,
        issuesOf: { kind: "view", name: free },
        givesSettings: true,
        view: free,
      };
    }
    case "rename-view": {
      const at = viewIndex(views, change.name);
      if (at === -1) return { refused: "no-such-view" };
      const to = change.to.trim();
      if (viewNameProblem(to) !== null) return { refused: "bad-name" };
      const taken = viewIndex(views, to);
      if (taken !== -1 && taken !== at) return { refused: "name-taken" };
      return {
        ...nothing,
        edits:
          to === change.name ? [] : [{ kind: "set-nido", path: [...VIEWS, at, "name"], value: to }],
        subject: viewSubject([change.name, to]),
        issuesOf: { kind: "view", name: to },
      };
    }
    case "remove-view": {
      const at = viewIndex(views, change.name);
      if (at === -1) return { refused: "no-such-view" };
      return {
        ...nothing,
        edits: [{ kind: "remove-nido", path: [...VIEWS, at] }],
        subject: viewSubject([change.name]),
      };
    }
    case "order-views": {
      // Reorder readable views in their existing slots. Leave unreadable views in place.
      const read = readCollection(page.frontmatter)?.views.map((view) => view.name) ?? [];
      const given = new Set(change.names);
      const isOrder = change.names.length === read.length && read.every((name) => given.has(name));
      if (!isOrder) return { refused: "view-order" };
      const slots = read.map((name) => viewIndex(views, name)).sort((a, b) => a - b);
      const order = views.map((_, at) => at);
      change.names.forEach((name, place) => {
        order[slots[place]!] = viewIndex(views, name);
      });
      return {
        ...nothing,
        edits: [{ kind: "order-nido-items", path: VIEWS, order }],
        subject: (each) => writtenViews(each).map((view) => view.name),
      };
    }
    case "view": {
      const at = viewIndex(views, change.name);
      if (at === -1) return { refused: "no-such-view" };
      const view = views[at]?.view;
      const settings = writtenSettings(change.settings).filter(
        ([key, value]) => !isPlainObject(view) || !isDeepStrictEqual(view[key], value),
      );
      return {
        ...nothing,
        edits: settingEdits(at, settings),
        subject: viewSubject([change.name]),
        issuesOf: { kind: "view", name: change.name },
        givesSettings: true,
        canRegroup: change.settings.hiddenGroups === undefined,
      };
    }
  }
}

function planField(page: Written, change: PageFieldChange): Planned {
  const { name } = change;
  if (!isField(name)) return { refused: "not-a-field" };
  const fields = nidoAt(page.data, FIELDS);
  const defined = isPlainObject(fields) ? fields : {};
  const definition = Object.hasOwn(defined, name) ? defined[name] : undefined;
  const at = (field: string, ...rest: (string | number)[]): NidoPath => [...FIELDS, field, ...rest];
  const subject = (names: readonly string[]) => (written: Written) =>
    names.map((each) => nidoAt(written.data, [...FIELDS, each]));
  const planned = (
    names: string[],
    views: FrontmatterEdit[] = [],
    items: ItemChange | null = null,
  ): Planned => {
    const made = definitionEdits(definition, at, change, page.spelling);
    if (!("edits" in made)) return made;
    return {
      edits: [...made.edits, ...views],
      subject: subject(names),
      issuesOf: { kind: "field", name: names.at(-1)! },
      givesSettings: false,
      canRegroup: change.kind !== "rename",
      view: null,
      items,
    };
  };
  /** The edits that rename the field in each view, or take it out. */
  const inViews = (to: string | null) =>
    writtenViews(page).flatMap(({ view }, place) =>
      isPlainObject(view) ? viewEdits(view, place, name, to) : [],
    );

  if (change.kind === "add") {
    if (!goodName(name)) return { refused: "bad-name" };
    if (definition !== undefined) return { refused: "name-taken" };
    return planned([name]);
  }
  if (definition === undefined) {
    // The Collection already has the new name. Retry only items that still use the old one.
    if (change.kind !== "rename" || !Object.hasOwn(defined, change.to)) {
      return { refused: "no-such-field" };
    }
    const { to } = change;
    return {
      edits: [],
      subject: subject([name, to]),
      issuesOf: null,
      givesSettings: false,
      view: null,
      items: { rename: name, to },
    };
  }
  switch (change.kind) {
    case "rename": {
      const { to } = change;
      if (!isField(to)) return { refused: "not-a-field" };
      if (!goodName(to)) return { refused: "bad-name" };
      if (to === name) {
        return {
          edits: [],
          subject: subject([name]),
          issuesOf: null,
          givesSettings: false,
          view: null,
          items: null,
        };
      }
      if (Object.hasOwn(defined, to)) return { refused: "name-taken" };
      return planned([name, to], inViews(to), { rename: name, to });
    }
    case "remove":
      return planned([name], inViews(null), { remove: name });
    case "rename-choice":
    case "remove-choice":
      return planChoice(page, change, definition, at, subject([name]));
    default:
      return planned([name]);
  }
}

/**
 * Plan the edits to the definition, views and items. If a previous attempt saved
 * the definition, retry only items that still use the old choice.
 */
function planChoice(
  page: Written,
  change: Extract<PageFieldChange, { kind: "rename-choice" | "remove-choice" }>,
  definition: unknown,
  at: (field: string, ...rest: (string | number)[]) => NidoPath,
  subject: (page: Written) => unknown,
): Planned {
  const { name, choice } = change;
  const { spelling } = page;
  const nothing = { subject, issuesOf: null, givesSettings: false, view: null };
  const type = typeOf(definition);
  if (!type || !choiceTypes.has(type)) return { refused: "choices" };
  const to = change.kind === "rename-choice" ? change.to.trim() : null;
  const items: ChoiceChange = { field: name, type, choice, to };
  const made = definitionEdits(definition, at, change, spelling);
  if (!("edits" in made)) {
    const isDone =
      "refused" in made &&
      made.refused === "no-such-choice" &&
      (to === null || writtenChoiceNames(definition, spelling).includes(to));
    return isDone ? { ...nothing, edits: [], items } : made;
  }
  if (to === choice) return { ...nothing, edits: [], items: null };
  const fields = readCollection(page.frontmatter)?.fields ?? [];
  const views = writtenViews(page).flatMap(({ view }, place) => {
    if (!isPlainObject(view)) return [];
    const isGrouped = groupedBy(choiceName(view.group), fields)?.name === name;
    return choiceViewEdits(view, place, spelling, items, isGrouped);
  });
  const issuesOf = { kind: "field", name } satisfies { kind: "field"; name: string };
  return { ...nothing, edits: [...made.edits, ...views], issuesOf, items };
}

/** Include the same pages that appear in the folder listing. */
async function itemPaths(
  nestRoot: string,
  folder: string,
  options: CollectionChangeOptions,
): Promise<string[]> {
  const listing: ListContentOptions = {};
  if (options.fs) listing.fs = options.fs;
  if (options.hidden) listing.hidden = options.hidden;
  const { entries } = await listContentWithHidden(nestRoot, folder, listing);
  return entries.flatMap(({ entry }) =>
    "kind" in entry && entry.kind === "page" ? [entry.pagePath] : [],
  );
}

/**
 * Read the item text and read-only flag without following links. Return null if the item can't be
 * read.
 */
async function itemState(nestRoot: string, path: string, options: CollectionChangeOptions) {
  const fs = options.fs ?? nodeFileSystem;
  try {
    const { absolutePath } = await resolveSafeContentMutationTarget(fs, nestRoot, path);
    const text = decodeText(await fs.readBytes(absolutePath));
    const readOnly = isReadOnlyMode((await fs.describe(absolutePath))?.mode);
    return text === null ? null : { text, readOnly };
  } catch {
    return null;
  }
}

/**
 * Skip built-in chat fields and items with no value for this field.
 * When removing a Collection field, keep the value if the item also
 * defines the field.
 */
function itemEdits(text: string, items: ItemChange): FrontmatterEdit[] {
  const name = "rename" in items ? items.rename : "remove" in items ? items.remove : items.field;
  const has = itemHas(text, name);
  if (!has.value || has.chats) return [];
  if ("rename" in items) return [{ kind: "rename-field", name, to: items.to }];
  if ("remove" in items) return has.defines ? [] : [{ kind: "remove-field", name }];
  const { data, spelling } = writtenIn(text);
  return choiceValueEdits(data, spelling, name, items.type, items.choice, items.to);
}

/** Check for a stored value, a local definition and a built-in chat field with this name. */
function itemHas(text: string, name: string) {
  const { data } = writtenIn(text);
  const own = isPlainObject(data.nido) && isPlainObject(data.nido.fields) ? data.nido.fields : {};
  return {
    value: Object.hasOwn(data, name),
    defines: Object.hasOwn(own, name),
    chats: isChatsOwnField(data, name),
  };
}

/** How many fields and views Core reads. */
const readCount = (collection: Collection | null) =>
  (collection?.fields.length ?? 0) + (collection?.views.length ?? 0);

/** Apply the edits in order, or return the reason the first one was refused. */
function editAll(text: string, edits: readonly FrontmatterEdit[]) {
  let made: ReturnType<typeof editFrontmatter> = { ok: true, text };
  for (const edit of edits) {
    if (!made.ok) break;
    made = editFrontmatter(made.text, edit);
  }
  return made;
}

/**
 * Clear hidden columns only when the field used for grouping changes.
 * Removing an explicit group can leave the same field in use by default.
 * Adding a status field can change the default without a view edit.
 */
function regroupedEdits(before: Written, after: Written): FrontmatterEdit[] {
  const groupings = (page: Written) => {
    const fields = readCollection(page.frontmatter)?.fields ?? [];
    return writtenViews(page).map(({ view }) =>
      isPlainObject(view) ? groupedBy(choiceName(view.group), fields)?.name : undefined,
    );
  };
  const now = groupings(after);
  const views = writtenViews(after);
  return groupings(before).flatMap((field, at) => {
    const view = views[at]?.view;
    const hides = isPlainObject(view) && view[HIDDEN_GROUPS] !== undefined;
    return hides && field !== now[at] ? settingEdits(at, [[HIDDEN_GROUPS, undefined]]) : [];
  });
}

/**
 * Apply the planned edits to the current text of the Collection page. If the block is missing, try
 * the edits in memory with a temporary ID. Return `no-nido-block` only if adding the block would let
 * the edits succeed, and `changes-more` if the block can't be added safely.
 */
function changeText(
  file: Pick<PageSaveFile, "text">,
  planned: Extract<Planned, { edits: unknown }>,
): PageRewrite<{ text: string; issues: FieldIssue[] }, CollectionChangeOutcome> {
  const answer = (outcome: CollectionChangeOutcome) => ({ answer: outcome });
  const made = editAll(file.text, planned.edits);
  if (!made.ok) {
    if (made.reason === "no-nido-block") {
      const text = withReplacedMarkdownId(file.text, createId());
      if (text === null) return answer({ status: "refused", reason: "changes-more" });
      const tried = changeText({ text }, planned);
      if ("answer" in tried) return tried;
    }
    return answer({ status: "refused", reason: made.reason });
  }
  const cleared = planned.canRegroup
    ? editAll(made.text, regroupedEdits(writtenIn(file.text), writtenIn(made.text)))
    : made;
  if (!cleared.ok) return answer({ status: "refused", reason: cleared.reason });
  const { text } = cleared;
  const { issuesOf, givesSettings } = planned;
  const isAsked = (issue: FieldIssue) =>
    issue.kind === issuesOf?.kind && issue.name === issuesOf.name;
  const before = readCollection(writtenIn(file.text).frontmatter);
  const after = readCollection(writtenIn(text).frontmatter);
  const issues = after?.issues.filter(isAsked) ?? [];
  const rest = unreadRest(after?.issues ?? []);
  if (rest) {
    // Reject edits that cross the read limit or leave new settings unchecked.
    // If the page already exceeds the limit, allow edits that shorten it even
    // when fewer fields or views are readable. This lets callers remove entries.
    const wasWhole = !unreadRest(before?.issues ?? []);
    const losesMore = text.length >= file.text.length && readCount(after) < readCount(before);
    const isUnchecked = givesSettings && !after?.views.some((view) => view.name === issuesOf?.name);
    if (wasWhole || losesMore || isUnchecked) {
      return answer({ status: "refused", reason: "collection-unreadable" });
    }
  }
  if (givesSettings) {
    // Reject settings that the view reader would discard.
    const known = before?.issues.filter(isAsked).map((issue) => issue.message) ?? [];
    const added = issues.filter((issue) => !known.includes(issue.message));
    if (added.length > 0) return answer({ status: "refused", reason: "bad-view", issues: added });
  }
  if (rest) issues.push(rest);
  return { write: text, saved: { text, issues } };
}

const deletesChoice = (items: ItemChange) => "choice" in items && items.to === null;

/** Apply the field or choice change to each affected item and report any skipped items. */
async function rewriteItems(
  nestRoot: string,
  paths: readonly string[],
  items: ItemChange,
  { writeAnyway = false, removeFromItems = false }: CollectionChangeRequest,
  options: CollectionChangeOptions,
): Promise<SkippedItem[]> {
  const skipped: SkippedItem[] = [];
  for (const path of paths) {
    try {
      const rewrite = () =>
        rewritePageFile(
          nestRoot,
          path,
          writeAnyway,
          options,
          (file): PageRewrite<null, SkippedItem["reason"] | null> => {
            // Report unreadable items because we can't tell whether they contain the field.
            if (!isPlainObject(frontmatterOf(file.text)?.data)) return { answer: "unreadable" };
            const edits = itemEdits(file.text, items);
            if (edits.length === 0) return { answer: null };
            // The caller never confirmed removal from items, so leave this item's value alone.
            if (deletesChoice(items) && !removeFromItems) return { answer: "has-choice" };
            let { text } = file;
            for (const edit of edits) {
              const made = editFrontmatter(text, edit);
              if (!made.ok) return { answer: made.reason };
              text = made.text;
            }
            return { write: text, saved: null };
          },
        );
      const result = await (options.runItemWrite?.(path, rewrite) ?? rewrite());
      if ("status" in result) skipped.push({ path, reason: result.status });
      else if ("answer" in result && result.answer !== null)
        skipped.push({ path, reason: result.answer });
    } catch {
      skipped.push({ path, reason: "failed" });
    }
  }
  return skipped;
}

/**
 * List the items that would change and flag the read-only ones. Return null if a rename would
 * overwrite a value or conflict with a built-in chat field.
 */
async function affectedItems(
  nestRoot: string,
  paths: readonly string[],
  items: ItemChange,
  options: CollectionChangeOptions,
): Promise<{ having: string[]; readOnly: string[] } | null> {
  const having: string[] = [];
  const readOnly: string[] = [];
  for (const item of paths) {
    const state = await itemState(nestRoot, item, options);
    if (state === null || itemEdits(state.text, items).length === 0) continue;
    having.push(item);
    const to = "rename" in items ? itemHas(state.text, items.to) : null;
    if (to !== null && (to.value || to.chats)) return null;
    if (state.readOnly) readOnly.push(item);
  }
  return { having, readOnly };
}

/** Return the folder path relative to the Nest root, or null for the root itself. */
const folderAt = (nestRoot: string, path: string) =>
  relative(resolve(nestRoot), resolve(nestRoot, path)).split(sep).join("/") || null;

/**
 * Check the field change before asking for confirmation. Return the reason for refusal or the
 * affected paths in code-unit order. Removing a Collection field leaves items with their own field
 * of the same name untouched.
 */
export async function itemsChangedBy(
  nestRoot: string,
  path: string,
  change: PageFieldChange,
  options: CollectionChangeOptions = {},
): Promise<
  { status: "items"; paths: string[] } | Extract<CollectionChangeOutcome, { status: "refused" }>
> {
  const none = { status: "items" as const, paths: [] };
  const folder = folderAt(nestRoot, path);
  const page = folder === null ? null : await itemState(nestRoot, `${folder}/page.md`, options);
  // The save says why it can't read the page.
  if (folder === null || page === null) return none;
  const planned = planField(writtenIn(page.text), change);
  if ("refused" in planned) return { status: "refused", reason: planned.refused };
  if ("unreadable" in planned) {
    return { status: "refused", reason: "unreadable-choice", entry: planned.unreadable };
  }
  const made = changeText(page, planned);
  if ("answer" in made && made.answer.status === "refused") return made.answer;
  if (planned.items === null) return none;
  const paths = await itemPaths(nestRoot, folder, options);
  const affected = await affectedItems(nestRoot, paths, planned.items, options);
  if (affected === null) return { status: "refused", reason: "name-taken" };
  return { status: "items", paths: affected.having.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)) };
}

/** What a view's rename or removal changes in the blocks' lists; null for any other change. */
function blockViewsChange(change: CollectionChange): BlockViewsChange | null {
  if (change.kind === "remove-view") return { remove: change.name };
  if (change.kind !== "rename-view") return null;
  const to = change.to.trim();
  return to === change.name ? null : { rename: change.name, to };
}

/** Save a Collection change at the given folder path. */
export async function changeCollection(
  nestRoot: string,
  path: string,
  request: CollectionChangeRequest,
  options: CollectionChangeOptions = {},
): Promise<CollectionChangeOutcome> {
  const { change } = request;
  if (!isChange(change)) return { status: "refused", reason: "bad-change" };
  const writeAnyway = request.writeAnyway ?? false;
  // Keep the plan and item paths for use after the Collection page is saved.
  const written: { planned: Extract<Planned, { edits: unknown }> | null; paths: string[] } = {
    planned: null,
    paths: [],
  };
  const inBlocks = blockViewsChange(change);
  const result = await rewritePageFile(
    nestRoot,
    path,
    writeAnyway,
    options,
    async (file, pagePath) => {
      const answer = (outcome: CollectionChangeOutcome) => ({ answer: outcome });
      // Use the folder path, just as we do when running a view.
      const asked = folderAt(nestRoot, path);
      if (asked === null || pagePath !== `${asked}/page.md`) {
        return answer({ status: "refused", reason: "not-a-page-folder" });
      }
      const page = writtenIn(file.text);
      const planned =
        change.kind === "field" ? planField(page, change.change) : planView(page, change);
      if ("refused" in planned) return answer({ status: "refused", reason: planned.refused });
      if ("unreadable" in planned) {
        return answer({
          status: "refused",
          reason: "unreadable-choice",
          entry: planned.unreadable,
        });
      }
      const changed = changedSinceBy(file, request, (text) => planned.subject(writtenIn(text)));
      if (changed) return answer(changed);
      const { items } = planned;
      if (items !== null) {
        written.paths = await itemPaths(nestRoot, posix.dirname(pagePath), options);
        const affected = await affectedItems(nestRoot, written.paths, items, options);
        if (affected === null) return answer({ status: "refused", reason: "name-taken" });
        const { having, readOnly } = affected;
        if (deletesChoice(items) && having.length > 0 && !request.removeFromItems) {
          return answer({ status: "items-have-choice", paths: having });
        }
        // Check every affected item before writing the first file.
        if (readOnly.length > 0 && !writeAnyway) {
          return answer({ status: "items-read-only", paths: readOnly });
        }
      }
      written.planned = planned;
      const made = changeText(file, planned);
      if (!("write" in made) || inBlocks === null) return made;
      // Save the view and its markers together so the returned revision covers both edits.
      const text = await withCollectionBlocks(
        nestRoot,
        posix.dirname(pagePath),
        pagePath,
        made.write,
        inBlocks,
      );
      return { write: text, saved: { ...made.saved, text } };
    },
  );
  if ("answer" in result) return result.answer;
  if (!("saved" in result)) return result;
  const { planned, paths } = written;
  const skipped = planned?.items
    ? await rewriteItems(nestRoot, paths, planned.items, request, options)
    : [];
  return {
    status: "saved",
    ...result.saved,
    revision: result.revision,
    view: planned?.view ?? null,
    skipped,
    blocks: inBlocks,
  };
}
