// A Collection's views, under `nido.collection.views`, in the order they're written:
//
//   - name: This week
//     layout: list
//     filter:
//       all:
//         - {field: due, is: this-week}
//         - {field: status, not-in-group: done}
//     sort: [{field: due, order: ascending}]
//     group: status
//     hidden-groups: [Done, null]
//     show: [status, priority, due]
//     checkbox: true
//     date: due
//     dates: [start, due]
//     picture: false
//
// In filters and sorts, use `field: title` for the page title.
//
// A view, condition, sort or shown field that can't be read is left out with an issue; the file
// stays as it is.

import { isPlainObject } from "../../settings/settings-evaluate.js";
import {
  anyOf,
  anyOfCode,
  choiceName,
  groupList,
  isCalendarDate,
  STATUS_GROUPS,
  type FieldDefinition,
  type FieldIssue,
} from "./field-definitions.js";
import type { ReadLimit } from "./read-limit.js";
import type { Spelling } from "./spelling.js";

export type ViewLayout = "list" | "table" | "board" | "calendar" | "timeline" | "gallery";
export const VIEW_LAYOUTS: readonly ViewLayout[] = [
  "list",
  "table",
  "board",
  "calendar",
  "timeline",
  "gallery",
];

export type FilterOp = "is" | "is-not" | "has" | "in-group" | "not-in-group";
export const FILTER_OPS: readonly FilterOp[] = ["is", "is-not", "has", "in-group", "not-in-group"];

/** Dates relative to today, for `is` and `is-not` on a date field. */
export type RelativeDate = "today" | "this-week" | "overdue";
export const RELATIVE_DATES: readonly RelativeDate[] = ["today", "this-week", "overdue"];

export interface FilterCondition {
  /** A field's name, or `title` for the page's title. */
  field: string;
  op: FilterOp;
  /** A choice or a status group by name, a date, a relative date, a number or `true`/`false`. */
  value: string | number | boolean;
}

/** "All of these" or "Any of these", which can hold groups of their own. */
export interface FilterGroup {
  match: "all" | "any";
  parts: (FilterCondition | FilterGroup)[];
}

export interface ViewSort {
  /** A field's name, or `title` for the page's title. */
  field: string;
  order: "ascending" | "descending";
}

export interface CollectionView {
  name: string;
  layout: ViewLayout;
  filter: FilterGroup | null;
  sort: ViewSort[];
  /** The status or single choice field a board's columns, or a list's groups, come from. */
  group: string | null;
  /**
   * Columns to hide on a board. Use null for items with no value and omit
   * the setting when all columns are visible. Keep values that have no items
   * yet, as they may appear again. Running the view returns every group.
   */
  hiddenGroups?: (string | null)[];
  /** The fields shown, besides the title, in order. */
  show: string[];
  /**
   * Enable a Done checkbox for each list item. Omit this setting when off. Tables and boards retain
   * the setting for a switch back to list layout.
   */
  checkbox?: boolean;
  /** The calendar's date field. Switching layouts preserves this setting. */
  date?: string;
  /**
   * A timeline uses one date range field or separate start and end fields. Switching layouts
   * preserves this setting.
   */
  dates?: string[];
  /**
   * Set to false to hide both pictures and text previews. Switching layouts preserves this setting.
   */
  picture?: false;
}

/**
 * Use the selected status or single-choice field if available. Otherwise
 * try the first status field, then the first single-choice field.
 * Return null if neither exists.
 */
export function groupedBy(group: string | null, fields: readonly FieldDefinition[]) {
  const named = fields.find((field) => field.name === group);
  if (named?.type === "status" || named?.type === "single-choice") return named;
  return (
    fields.find((field) => field.type === "status") ??
    fields.find((field) => field.type === "single-choice") ??
    null
  );
}

const isSingleDate = ({ type }: FieldDefinition) => type === "date" || type === "date-time";
const holdsDates = (field: FieldDefinition) => isSingleDate(field) || field.type === "date-range";

/**
 * Use the calendar's chosen field, then Due, then the first field that holds dates. Return null if
 * none qualify.
 */
export function calendarField(view: CollectionView, fields: readonly FieldDefinition[]) {
  const dated = fields.filter(holdsDates);
  return (
    dated.find((field) => field.name === view.date) ??
    dated.find((field) => field.name.toLowerCase() === "due") ??
    dated[0] ??
    null
  );
}

/**
 * Use the timeline's chosen fields. Otherwise, try Start and Due if both hold single dates, then
 * the first date range field. Return null if neither option works.
 */
export function timelineFields(
  view: CollectionView,
  fields: readonly FieldDefinition[],
): FieldDefinition[] | null {
  if (view.dates !== undefined) {
    const named = view.dates.flatMap((name) => fields.find((field) => field.name === name) ?? []);
    if (named.length === view.dates.length && fitsTimeline(named)) return named;
  }
  const single = (name: string) =>
    fields.find((field) => isSingleDate(field) && field.name.toLowerCase() === name);
  const [start, due] = [single("start"), single("due")];
  if (start && due) return [start, due];
  const range = fields.find((field) => field.type === "date-range");
  return range ? [range] : null;
}

/** Whether `fields` are one date range, or two single dates. */
function fitsTimeline(fields: readonly FieldDefinition[]): boolean {
  return fields.length === 1
    ? fields[0]?.type === "date-range"
    : fields.length === 2 && fields.every(isSingleDate);
}

/** What in a name keeps it from naming a view, as "has … in its name" says it. */
const NAME_FAULTS = [
  { has: ",", what: "a comma" },
  { has: '"', what: "a double quote" },
  { has: "-->", what: "`-->`" },
  { has: "\n", what: "a line break" },
  { has: "\r", what: "a line break" },
];

/**
 * Why `name` can't name a view, or null when it can. A page's collection block lists its views by
 * name in an HTML comment, between double quotes and split at commas.
 */
export function viewNameProblem(name: string): string | null {
  if (name.trim() === "") return "A view needs a name.";
  const fault = NAME_FAULTS.find((known) => name.includes(known.has));
  return fault ? `A view's name can't have ${fault.what}.` : null;
}

const isOneOf = <Value extends string>(values: readonly Value[], value: unknown): value is Value =>
  values.some((known) => known === value);

/**
 * The conditions and groups one filter can hold. An alias can use a group again and again, so a
 * short file can hold more than there's time to read.
 */
const MAX_FILTER_PARTS = 1000;

/**
 * Filters and sorts treat the page title as text. Lowercase `title` is reserved. A Collection can
 * still define a separate field named `Title`.
 */
export const TITLE = "title";
const TITLE_FIELD: FieldDefinition = { name: TITLE, type: "text", choices: [], show: null };

/** The Collection's fields and their choices, each found by name. */
class FieldsByName {
  private readonly fields = new Map<string, FieldDefinition>();
  private readonly choices = new Map<FieldDefinition, ReadonlySet<string>>();

  constructor(fields: readonly FieldDefinition[]) {
    for (const field of fields) {
      if (!this.fields.has(field.name)) this.fields.set(field.name, field);
    }
  }

  get(name: string): FieldDefinition | undefined {
    return this.fields.get(name);
  }

  hasChoice(field: FieldDefinition, name: string): boolean {
    let names = this.choices.get(field);
    if (names === undefined) {
      names = new Set(field.choices.map((choice) => choice.name));
      this.choices.set(field, names);
    }
    return names.has(name);
  }
}

/** Reads one view's parts, pushing an issue for each part left out. */
class ViewReader {
  private filterParts = 0;

  constructor(
    private readonly view: string,
    private readonly fields: FieldsByName,
    private readonly spelling: Spelling,
    private readonly limit: ReadLimit,
    private readonly issues: FieldIssue[],
  ) {}

  private problem(message: string) {
    this.issues.push({
      kind: "view",
      name: this.view,
      message: `The view ${this.view} ${message}`,
      viewOpens: true,
    });
  }

  /**
   * The field that `holder[key]` names. YAML reads a field's own name as text but `show: [2026]`
   * as a number, so a number or `true`/`false` here is the text it would be as a name.
   */
  private field(holder: object, key: string | number, doing: string): FieldDefinition | null {
    const written: unknown = Object.getOwnPropertyDescriptor(holder, key)?.value;
    const name = typeof written === "string" ? written : choiceName(written);
    if (!this.limit.take(name)) return null;
    if (name === null) {
      this.problem(`${doing} ${this.spelling.shown(holder, key)}, which isn't a field's name.`);
      return null;
    }
    const field = this.fields.get(name);
    if (!field) this.problem(`${doing} \`${name}\`, which the Collection doesn't have.`);
    return field ?? null;
  }

  /** Resolve a filter or sort field, including the built-in page title. */
  private titleOrField(holder: Record<string, unknown>, doing: string): FieldDefinition | null {
    return holder.field === TITLE ? TITLE_FIELD : this.field(holder, "field", doing);
  }

  /** Whether `name` is already in `taken`, with an issue when it is. */
  private twice(name: string, taken: ReadonlySet<string>, doing: string): boolean {
    if (!taken.has(name)) return false;
    this.problem(`${doing} \`${name}\` twice; the first is kept.`);
    return true;
  }

  /**
   * What `condition[op]` is as `field` reads it, for `is` or `is-not`: a choice or a status by its
   * name, text as text. Or the issue's wording when it doesn't fit.
   */
  private conditionValue(
    field: FieldDefinition,
    condition: Record<string, unknown>,
    op: FilterOp,
  ): { value: string | number | boolean } | string {
    const value = condition[op];
    const text = this.spelling.text(condition, op);
    const shown = this.spelling.shown(condition, op);
    switch (field.type) {
      case "text":
      case "url":
      case "email":
      case "phone":
        return text === null ? `${shown}, which isn't text` : { value: text };
      case "number":
        return typeof value === "number" && Number.isFinite(value)
          ? { value }
          : `${shown}, which isn't a number`;
      case "checkbox":
        return typeof value === "boolean"
          ? { value }
          : `${shown}, which isn't \`true\` or \`false\``;
      // Filter by the calendar day. A range matches on each of its days.
      case "date":
      case "date-time":
      case "date-range":
        return isOneOf(RELATIVE_DATES, value) || isCalendarDate(value)
          ? { value }
          : `${shown}, which isn't ${anyOf(["a date", ...RELATIVE_DATES])}`;
      case "single-choice":
      case "status": {
        const name = choiceName(text);
        if (name !== null && this.fields.hasChoice(field, name)) {
          return { value: name };
        }
        return `${shown}, which isn't one of its ${field.type === "status" ? "statuses" : "choices"}`;
      }
      case "multi-choice":
        return `${shown}, which takes \`has\``;
    }
  }

  private condition(written: Record<string, unknown>): FilterCondition | null {
    const ops = FILTER_OPS.filter((op) => Object.hasOwn(written, op));
    const field = this.titleOrField(written, "filters on");
    if (!field) return null;
    const [op] = ops;
    const keys = this.limit.keysOf(written);
    if (this.limit.reached) return null;
    if (op === undefined || ops.length > 1 || keys.length !== 2) {
      this.problem(
        `has a condition on \`${field.name}\` that needs one of ${anyOfCode(FILTER_OPS)}.`,
      );
      return null;
    }
    const value = written[op];
    if (!this.limit.take(value)) return null;
    const looks = `looks for \`${field.name}\``;
    if (op === "in-group" || op === "not-in-group") {
      if (field.type !== "status") {
        this.problem(`${looks} with \`${op}\`, which only a status field takes.`);
        return null;
      }
      if (!isOneOf(STATUS_GROUPS, value)) {
        const text = this.spelling.text(written, op);
        const group = text === null ? this.spelling.shown(written, op) : `the group ${text}`;
        this.problem(`${looks} in ${group}, which isn't ${groupList}.`);
        return null;
      }
      return { field: field.name, op, value };
    }
    if (op === "has") {
      const name = choiceName(this.spelling.text(written, op));
      if (field.type !== "multi-choice") {
        this.problem(`${looks} with \`has\`, which only a multi choice field takes.`);
        return null;
      }
      if (name === null || !this.fields.hasChoice(field, name)) {
        this.problem(
          `${looks} to have ${this.spelling.shown(written, op)}, which isn't one of its choices.`,
        );
        return null;
      }
      return { field: field.name, op, value: name };
    }
    if (field.type === "multi-choice") {
      this.problem(`${looks} with \`${op}\`; a multi choice field takes \`has\`.`);
      return null;
    }
    const read = this.conditionValue(field, written, op);
    if (typeof read === "string") {
      this.problem(`${looks} to be ${read}.`);
      return null;
    }
    return { field: field.name, op, value: read.value };
  }

  filter(written: unknown): FilterGroup | null {
    this.filterParts = 0;
    const before = this.issues.length;
    const read = this.filterGroup(written, []);
    if (this.filterParts <= MAX_FILTER_PARTS) return read;
    this.issues.length = before;
    this.problem(`has a filter with more than ${MAX_FILTER_PARTS} conditions.`);
    return null;
  }

  /** `holders` are the groups `written` is in: an alias can put one inside itself. */
  private filterGroup(written: unknown, holders: readonly object[]): FilterGroup | null {
    if (!isPlainObject(written)) {
      this.problem("has a filter that isn't `all:` or `any:` with a list of conditions.");
      return null;
    }
    const keys = this.limit.keysOf(written);
    if (this.limit.reached) return null;
    const [match] = keys;
    const parts = match === undefined ? undefined : written[match];
    if (keys.length !== 1 || (match !== "all" && match !== "any") || !Array.isArray(parts)) {
      this.problem("has a filter that isn't `all:` or `any:` with a list of conditions.");
      return null;
    }
    const read: FilterGroup["parts"] = [];
    const within = [...holders, written];
    for (const part of parts) {
      this.filterParts += 1;
      if (this.filterParts > MAX_FILTER_PARTS || !this.limit.take()) return null;
      if (isPlainObject(part) && ("all" in part || "any" in part)) {
        if (within.includes(part)) {
          this.problem("has a filter with a group that holds itself.");
          continue;
        }
        const group = this.filterGroup(part, within);
        if (group) read.push(group);
      } else if (isPlainObject(part) && "field" in part) {
        const condition = this.condition(part);
        if (condition) read.push(condition);
      } else {
        this.problem("has a condition that isn't `{field: …, is: …}`.");
      }
    }
    return { match, parts: read };
  }

  sort(written: unknown): ViewSort[] {
    if (written === undefined || written === null) return [];
    if (!Array.isArray(written)) {
      this.problem("has a sort that isn't a list, such as `[{field: due}]`.");
      return [];
    }
    const sorts: ViewSort[] = [];
    const sorted = new Set<string>();
    for (const sort of written) {
      if (!this.limit.take()) break;
      if (!isPlainObject(sort)) {
        this.problem("has a sort that isn't `{field: …, order: …}`.");
        continue;
      }
      const field = this.titleOrField(sort, "sorts by");
      if (!field) continue;
      if (this.twice(field.name, sorted, "sorts by")) continue;
      const order = sort.order ?? "ascending";
      if (order !== "ascending" && order !== "descending") {
        this.problem(
          `sorts \`${field.name}\` ${this.spelling.text(sort, "order") ?? `by ${this.spelling.shown(sort, "order")}`}, which isn't \`ascending\` or \`descending\`.`,
        );
        continue;
      }
      sorted.add(field.name);
      sorts.push({ field: field.name, order });
    }
    return sorts;
  }

  group(view: Record<string, unknown>): string | null {
    if (view.group === undefined || view.group === null) return null;
    const field = this.field(view, "group", "groups by");
    if (!field) return null;
    if (field.type !== "status" && field.type !== "single-choice") {
      this.problem(`groups by \`${field.name}\`, which isn't a status or single choice field.`);
      return null;
    }
    return field.name;
  }

  hiddenGroups(view: Record<string, unknown>): (string | null)[] {
    const written = view["hidden-groups"];
    if (written === undefined || written === null) return [];
    if (!Array.isArray(written)) {
      this.problem("has a `hidden-groups` that isn't a list of values.");
      return [];
    }
    const hidden = new Set<string | null>();
    for (const [at, value] of written.entries()) {
      if (!this.limit.take(value)) break;
      if (typeof value === "object" && value !== null) {
        this.problem(`hides ${this.spelling.shown(written, at)}, which isn't a value.`);
      } else {
        hidden.add(choiceName(this.spelling.text(written, at)));
      }
    }
    return [...hidden];
  }

  /** Return `view[key]` if it's a boolean. Otherwise, return `without`. */
  toggle(view: Record<string, unknown>, key: "checkbox" | "picture", without: boolean): boolean {
    const written = view[key];
    if (typeof written === "boolean") return written;
    if (written !== undefined && written !== null) {
      this.problem(`has ${this.spelling.setting(view, key)}, which isn't \`true\` or \`false\`.`);
    }
    return without;
  }

  date(view: Record<string, unknown>): string | null {
    if (view.date === undefined || view.date === null) return null;
    const field = this.field(view, "date", "places items by");
    if (!field) return null;
    if (!holdsDates(field)) {
      this.problem(
        `places items by \`${field.name}\`, which isn't a date, date and time or date range field.`,
      );
      return null;
    }
    return field.name;
  }

  /**
   * If either timeline field is invalid, ignore the whole pair so the view can use its defaults.
   */
  dates(written: unknown): string[] {
    if (written === undefined || written === null) return [];
    if (!Array.isArray(written)) {
      this.problem("has `dates` that aren't a list of fields.");
      return [];
    }
    if (written.length === 0) return [];
    const fields: FieldDefinition[] = [];
    const named = new Set<string>();
    // A third field is enough to tell us the list is too long.
    for (const at of written.slice(0, 3).keys()) {
      const field = this.field(written, at, "places items by");
      if (!field) return [];
      named.add(field.name);
      fields.push(field);
    }
    if (!fitsTimeline(fields) || named.size < fields.length) {
      this.problem(
        "has `dates` that aren't one date range field, or two date or date and time fields.",
      );
      return [];
    }
    return [...named];
  }

  show(written: unknown): string[] {
    if (written === undefined || written === null) return [];
    if (!Array.isArray(written)) {
      this.problem("has a `show` that isn't a list of fields.");
      return [];
    }
    const shown = new Set<string>();
    for (const at of written.keys()) {
      if (this.limit.reached) break;
      const field = this.field(written, at, "shows");
      if (field && !this.twice(field.name, shown, "shows")) shown.add(field.name);
    }
    return [...shown];
  }
}

/**
 * The views in `written`, a `views:` value, checked against the Collection's `fields`. Stops once
 * `limit` is reached.
 */
export function readCollectionViews(
  written: unknown,
  fields: readonly FieldDefinition[],
  spelling: Spelling,
  limit: ReadLimit,
): { views: CollectionView[]; issues: FieldIssue[] } {
  const views: CollectionView[] = [];
  const issues: FieldIssue[] = [];
  const issue = (name: string | null, message: string) =>
    issues.push({ kind: "view", name, message });
  if (written === undefined || written === null) return { views, issues };
  if (!Array.isArray(written)) {
    issue(null, "The Collection's `views` aren't a list of views.");
    return { views, issues };
  }
  const byName = new FieldsByName(fields);
  for (const view of written) {
    if (!limit.take()) break;
    if (!isPlainObject(view)) {
      issue(null, "A view isn't a list of settings, such as `{name: All, layout: table}`.");
      continue;
    }
    // A name that reads as a number or `true`/`false` is its text; spaces at its ends aren't kept.
    const name = (choiceName(spelling.text(view, "name")) ?? "").trim();
    if (!limit.take(name)) break;
    if (name === "") {
      issue(null, "A view has no name.");
      continue;
    }
    const fault = NAME_FAULTS.find((known) => name.includes(known.has));
    if (fault) {
      issue(name, `The view “${name}” has ${fault.what} in its name.`);
      continue;
    }
    const { layout } = view;
    if (!isOneOf(VIEW_LAYOUTS, layout)) {
      issue(
        name,
        layout === undefined || layout === null
          ? `The view ${name} has no layout: ${anyOfCode(VIEW_LAYOUTS)}.`
          : `The view ${name} has ${spelling.setting(view, "layout")}, which isn't ${anyOfCode(VIEW_LAYOUTS)}.`,
      );
      continue;
    }
    if (views.some((kept) => kept.name === name)) {
      issue(name, `The view ${name} is named twice; the first is kept.`);
      continue;
    }
    const reader = new ViewReader(name, byName, spelling, limit, issues);
    const read: CollectionView = {
      name,
      layout,
      group: reader.group(view),
      filter: view.filter === undefined || view.filter === null ? null : reader.filter(view.filter),
      sort: reader.sort(view.sort),
      show: reader.show(view.show),
    };
    const hiddenGroups = reader.hiddenGroups(view);
    if (hiddenGroups.length > 0) read.hiddenGroups = hiddenGroups;
    if (reader.toggle(view, "checkbox", false)) read.checkbox = true;
    const date = reader.date(view);
    if (date !== null) read.date = date;
    const dates = reader.dates(view.dates);
    if (dates.length > 0) read.dates = dates;
    if (!reader.toggle(view, "picture", true)) read.picture = false;
    if (limit.reached) break;
    views.push(read);
  }
  return { views, issues };
}
