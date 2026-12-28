// Runs a Collection's view over its items: the filter, then the sort, then the groups. Reading
// only; nothing here writes.
//
// - `is-not` keeps every item `is` leaves out, empty ones included. A value that doesn't fit its
//   field's type matches no `is`, `has` or `in-group`.
// - `title` in a filter or a sort is the title the item shows, compared as text.
// - Text matches whether an accented letter was saved as one character or two. Capitals count.
// - An empty filter group keeps every item, so a filter whose conditions couldn't be read hides
//   nothing.
// - Dates relative to today: `today`, `this-week` (the week starts on Monday, `WEEK_STARTS_ON`),
//   and `overdue`, before today whatever the status.
// - A range matches every day it covers and every week it overlaps. It's overdue
//   after its last day. A range with only a start counts as a single date.
// - Empty values sort last, ascending or descending, but an empty checkbox sorts as unchecked.
//   Choices sort in their field's order, and statuses by group (To do, In progress, Done), then in
//   their field's order. Unlisted ones come after the listed. Ties go to the title, then the path.
// - Values that don't fit their field sort after those that do, by their text. A list or a group of
//   values counts as no text, so those tie.
// - A board's groups: one per choice in that order. On a choice field, then one per unlisted value
//   and the empty one; on a status field, those two come first, so Done's statuses come last.
// - Calendars and timelines list items with no usable date separately, in view order, even when the
//   caller requests specific days.

import {
  calendarField,
  groupedBy,
  timelineFields,
  TITLE,
  type CollectionView,
  type FilterCondition,
  type FilterGroup,
} from "./collection-views.js";
import {
  calendarDay,
  fieldIssue,
  isBefore,
  isCalendarDate,
  momentOf,
  STATUS_GROUPS,
  type FieldChoice,
  type FieldDefinition,
  type FieldIssue,
} from "./field-definitions.js";
import type { FieldValue, PageField } from "./page-fields.js";

/** The day `this-week` starts on: 0 for Sunday to 6 for Saturday. Monday, as ISO 8601 has it. */
export const WEEK_STARTS_ON = 1;

/** What a view needs of an item. */
export interface ViewItem {
  /** Nest-relative path, for a steady order between items with the same title. */
  path: string;
  title: string;
  fields: PageField[];
  /**
   * Field errors for this item. If the end precedes the start, the view reports the error on a copy
   * of the item.
   */
  issues?: FieldIssue[];
}

/** First and last days in YYYY-MM-DD format. For a single day, both dates are the same. */
export interface PlacedItem {
  path: string;
  first: string;
  last: string;
}

export interface ViewDates {
  /** The fields the days come from: one, or a timeline's start and end. */
  fields: string[];
  /** The items with a date, in the view's order. */
  placed: PlacedItem[];
  /** The paths of the items with no date, or with one that can't be read, in the view's order. */
  undated: string[];
}

export interface ViewGroup {
  /** The choice's name, or null for the items with no value. */
  value: string | null;
  /** The field's choice; null for an unlisted value and for the empty group. */
  choice: FieldChoice | null;
  listed: boolean;
  /** Its items' paths, in the view's order. Each item is once in the run's `items`. */
  paths: string[];
}

export interface ViewRun<Item extends ViewItem> {
  /** The items the filter keeps, in the view's order. */
  items: Item[];
  /** The groups, for a board or a view with `group`; null otherwise. */
  group: { field: string; groups: ViewGroup[] } | null;
  /** A board with no status or single choice field to group by asks which field to use. */
  needsGroupField: boolean;
  /**
   * Date fields, dated items and undated paths for calendars and timelines. Other layouts return
   * null.
   */
  dates: ViewDates | null;
  /** True when a calendar or timeline has no suitable date fields. */
  needsDateField: boolean;
}

export interface RunViewOptions {
  /** The day the view runs on, as `2027-01-14`, in the reader's own time zone. */
  today: string;
  weekStartsOn?: number;
  /**
   * Calendars and timelines include items that overlap these days, including both endpoints.
   * Undated items always remain. Other layouts ignore this option.
   */
  days?: { first: string; last: string };
}

const DAY_MS = 24 * 60 * 60 * 1000;

const dayOf = (date: string) => new Date(`${date}T00:00:00Z`);
const dateOf = (time: number) => new Date(time).toISOString().slice(0, 10);

/** Throws a `RangeError` unless `weekStartsOn` is a whole day from 0, Sunday, to 6, Saturday. */
function checkWeekStart(weekStartsOn: number) {
  if (!Number.isInteger(weekStartsOn) || weekStartsOn < 0 || weekStartsOn > 6) {
    throw new RangeError(`The week can't start on day ${weekStartsOn}: use 0, Sunday, to 6.`);
  }
}

/**
 * Throws a `RangeError` unless `today` is a calendar date as `2027-01-14`, the week starts on a day
 * from 0 to 6, and any `days` are two dates in order.
 */
export function checkRunOptions(options: RunViewOptions) {
  if (!isCalendarDate(options.today)) {
    throw new RangeError(`"${options.today}" isn't a date as 2027-01-14.`);
  }
  // Only a missing day means Monday: null, from outside TypeScript, is refused.
  checkWeekStart(options.weekStartsOn === undefined ? WEEK_STARTS_ON : options.weekStartsOn);
  if (options.days === undefined) return;
  const { first, last } = options.days;
  for (const day of [first, last]) {
    if (!isCalendarDate(day)) throw new RangeError(`"${day}" isn't a date as 2027-01-14.`);
  }
  if (last < first) throw new RangeError(`The last day, ${last}, is before the first, ${first}.`);
}

/** The first and last day of the week `date` is in. */
export function weekOf(date: string, weekStartsOn = WEEK_STARTS_ON) {
  checkWeekStart(weekStartsOn);
  const day = dayOf(date);
  const back = (day.getUTCDay() - weekStartsOn + 7) % 7;
  const first = day.getTime() - back * DAY_MS;
  return { first: dateOf(first), last: dateOf(first + 6 * DAY_MS) };
}

/**
 * Return the displayed page title for `title`. For other names, return the field value or an empty
 * value if the field is missing.
 */
function valueOf(item: ViewItem, name: string): FieldValue {
  if (name === TITLE) return { kind: "text", text: item.title };
  return item.fields.find((field) => field.name === name)?.value ?? { kind: "empty" };
}

/** Whether the days from `first` to `last` match. They're the same day for a single date. */
function matchesDays(
  first: string,
  last: string,
  wanted: FilterCondition["value"],
  options: RunViewOptions,
): boolean {
  if (typeof wanted !== "string") return false;
  if (wanted === "overdue") return last < options.today;
  if (wanted === "this-week") {
    const week = weekOf(options.today, options.weekStartsOn);
    return first <= week.last && last >= week.first;
  }
  const day = wanted === "today" ? options.today : wanted;
  return first <= day && last >= day;
}

/** Get the calendar days to use for filtering, without converting time zones. */
function daysOf({ start, end }: { start: string; end: string | null }) {
  const first = calendarDay(start);
  const last = calendarDay(end ?? start);
  // Different time zones can put the end date before the start date.
  // In that case, count the start day alone so the range still matches it.
  return { first, last: last < first ? first : last };
}

/**
 * Use the same form for comparison whether an app saved `é` as one character or as `e` plus an
 * accent.
 */
const composed = (text: string) => text.normalize("NFC");

/** Whether `value` is what an `is` condition looks for. */
function isValue(value: FieldValue, wanted: FilterCondition["value"], options: RunViewOptions) {
  switch (value.kind) {
    case "text":
      return typeof wanted === "string" && composed(value.text) === composed(wanted);
    case "url":
      return value.url === wanted;
    case "email":
      return value.email === wanted;
    case "phone":
      return value.phone === wanted;
    case "number":
      return value.number === wanted;
    case "checkbox":
      return value.checked === wanted;
    case "date":
      return matchesDays(value.date, value.date, wanted, options);
    case "date-time": {
      const day = calendarDay(value.dateTime);
      return matchesDays(day, day, wanted, options);
    }
    case "date-range": {
      const { first, last } = daysOf(value);
      return matchesDays(first, last, wanted, options);
    }
    case "choice":
      return value.choice === wanted;
    case "empty":
      // An empty checkbox is unchecked.
      return wanted === false;
    case "choices":
    case "written":
      return false;
  }
}

function statusGroup(field: FieldDefinition | undefined, value: FieldValue) {
  if (value.kind !== "choice") return null;
  return field?.choices.find((choice) => choice.name === value.choice)?.group ?? null;
}

function matches(
  item: ViewItem,
  part: FilterCondition | FilterGroup,
  fields: readonly FieldDefinition[],
  options: RunViewOptions,
): boolean {
  if ("match" in part) {
    if (part.parts.length === 0) return true;
    const test = (inner: FilterCondition | FilterGroup) => matches(item, inner, fields, options);
    return part.match === "all" ? part.parts.every(test) : part.parts.some(test);
  }
  const value = valueOf(item, part.field);
  const field = fields.find((known) => known.name === part.field);
  switch (part.op) {
    case "is":
      return isValue(value, part.value, options);
    case "is-not":
      return !isValue(value, part.value, options);
    case "has":
      return value.kind === "choices" && value.choices.includes(String(part.value));
    case "in-group":
      return statusGroup(field, value) === part.value;
    case "not-in-group":
      return statusGroup(field, value) !== part.value;
  }
}

/** Compare dates and times as written, ignoring time zones. */
function byMoment(a: string, b: string): number {
  const [left, right] = [momentOf(a), momentOf(b)];
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Text in order, numbers read as numbers, case ignored. */
export const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** `field`'s choices in order: a status field's by group, then as written in each group. */
function orderedChoices(field: FieldDefinition): FieldChoice[] {
  if (field.type !== "status") return [...field.choices];
  const rank = (choice: FieldChoice) =>
    choice.group === null ? STATUS_GROUPS.length : STATUS_GROUPS.indexOf(choice.group);
  // The sort is stable, so each group keeps its choices as written.
  return [...field.choices].sort((a, b) => rank(a) - rank(b));
}

// Each field's choices to their place in order, so a sort doesn't order them at each comparison.
const ranks = new WeakMap<FieldDefinition, Map<string, number>>();

/** Where `choice` is in `field`'s ordered choices; unlisted ones come after the listed. */
function choiceRank(field: FieldDefinition | undefined, choice: string): number {
  if (field === undefined) return Number.POSITIVE_INFINITY;
  let rank = ranks.get(field);
  if (rank === undefined) {
    rank = new Map();
    // A name written twice keeps its first place.
    for (const [at, known] of orderedChoices(field).entries()) {
      if (!rank.has(known.name)) rank.set(known.name, at);
    }
    ranks.set(field, rank);
  }
  return rank.get(choice) ?? Number.POSITIVE_INFINITY;
}

/**
 * Where a value goes whichever way the sort runs: 0 for most, 1 for an unlisted choice or a value
 * that doesn't fit its type, 2 for an empty one.
 */
function place(field: FieldDefinition | undefined, value: FieldValue): number {
  if (value.kind === "empty") return 2;
  if (value.kind === "written") return 1;
  const first =
    value.kind === "choice" ? value.choice : value.kind === "choices" ? value.choices[0] : null;
  return first !== null &&
    first !== undefined &&
    choiceRank(field, first) === Number.POSITIVE_INFINITY
    ? 1
    : 0;
}

/** Compares two values of `field` in the same place, as the ascending order has them. */
function compareValues(field: FieldDefinition | undefined, a: FieldValue, b: FieldValue): number {
  if (place(field, a) !== 0) return collator.compare(textOf(a), textOf(b));
  if (a.kind === "number" && b.kind === "number") return a.number - b.number;
  if (a.kind === "checkbox" && b.kind === "checkbox") return Number(a.checked) - Number(b.checked);
  if (a.kind === "date" && b.kind === "date") return a.date < b.date ? -1 : a.date > b.date ? 1 : 0;
  if (a.kind === "date-time" && b.kind === "date-time") {
    return byMoment(a.dateTime, b.dateTime);
  }
  if (a.kind === "date-range" && b.kind === "date-range") {
    // Sort by start, then end. When starts match, a range with no end comes first.
    return (
      byMoment(a.start, b.start) ||
      (a.end === null ? (b.end === null ? 0 : -1) : b.end === null ? 1 : byMoment(a.end, b.end))
    );
  }
  if (a.kind === "choice" && b.kind === "choice") {
    return choiceRank(field, a.choice) - choiceRank(field, b.choice);
  }
  if (a.kind === "choices" && b.kind === "choices") {
    // Choice by choice, in the field's order; an unlisted one after the listed.
    for (let index = 0; index < Math.min(a.choices.length, b.choices.length); index += 1) {
      const difference =
        choiceRank(field, a.choices[index]!) - choiceRank(field, b.choices[index]!);
      if (difference !== 0 && !Number.isNaN(difference)) return Math.sign(difference);
    }
    return a.choices.length - b.choices.length;
  }
  return collator.compare(textOf(a), textOf(b));
}

/**
 * A written value's text, or none for a list or a group of values. Those aren't written out: with
 * YAML's aliases, one can hold itself, or a short file can repeat one millions of times.
 */
function plainText(written: unknown): string {
  return typeof written === "string" || typeof written === "number" || typeof written === "boolean"
    ? String(written)
    : "";
}

function textOf(value: FieldValue): string {
  switch (value.kind) {
    case "text":
      return value.text;
    case "url":
      return value.url;
    case "email":
      return value.email;
    case "phone":
      return value.phone;
    case "number":
      return String(value.number);
    case "checkbox":
      return String(value.checked);
    case "date":
      return value.date;
    case "date-time":
      return value.dateTime;
    case "date-range":
      return value.end === null ? value.start : `${value.start}/${value.end}`;
    case "choice":
      return value.choice;
    case "choices":
      return value.choices.join(", ");
    case "written":
      return plainText(value.written);
    case "empty":
      return "";
  }
}

/**
 * The value an item sorts by: an empty checkbox is unchecked, as in a filter, whether the
 * Collection or the item itself defines the field.
 */
function sortValue(item: ViewItem, field: FieldDefinition | undefined, name: string): FieldValue {
  if (name === TITLE) return valueOf(item, name);
  const own = item.fields.find((known) => known.name === name);
  const value = own?.value ?? { kind: "empty" };
  const type = field?.type ?? own?.definition?.type;
  return value.kind === "empty" && type === "checkbox"
    ? { kind: "checkbox", checked: false }
    : value;
}

function sortItems<Item extends ViewItem>(
  items: Item[],
  view: CollectionView,
  fields: readonly FieldDefinition[],
): Item[] {
  return [...items].sort((a, b) => {
    for (const sort of view.sort) {
      const field = fields.find((known) => known.name === sort.field);
      const [left, right] = [sortValue(a, field, sort.field), sortValue(b, field, sort.field)];
      const placed = place(field, left) - place(field, right);
      if (placed !== 0) return placed;
      if (left.kind === "empty") continue;
      const compared = compareValues(field, left, right);
      if (compared !== 0) return sort.order === "ascending" ? compared : -compared;
    }
    return collator.compare(a.title, b.title) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  });
}

/** The field a view's items are grouped by: its `group`, else a board's first status field. */
function groupField(view: CollectionView, fields: readonly FieldDefinition[]) {
  if (view.group !== null) return fields.find((field) => field.name === view.group) ?? null;
  if (view.layout !== "board") return null;
  return groupedBy(null, fields);
}

function groupItems<Item extends ViewItem>(field: FieldDefinition, items: Item[]): ViewGroup[] {
  const listed: ViewGroup[] = orderedChoices(field).map((choice) => ({
    value: choice.name,
    choice,
    listed: true,
    paths: [],
  }));
  const unlisted = new Map<string, ViewGroup>();
  const empty: ViewGroup = { value: null, choice: null, listed: false, paths: [] };
  for (const item of items) {
    const value = valueOf(item, field.name);
    // A value that isn't one choice, such as a list, goes with the empty ones.
    if (value.kind !== "choice") {
      empty.paths.push(item.path);
      continue;
    }
    const group = listed.find((known) => known.value === value.choice);
    if (group) {
      group.paths.push(item.path);
      continue;
    }
    const found = unlisted.get(value.choice) ?? {
      value: value.choice,
      choice: null,
      listed: false,
      paths: [],
    };
    found.paths.push(item.path);
    unlisted.set(value.choice, found);
  }
  const others = [...unlisted.values()].sort((a, b) =>
    collator.compare(a.value ?? "", b.value ?? ""),
  );
  return field.type === "status" ? [empty, ...others, ...listed] : [...listed, ...others, empty];
}

/**
 * Return the item's first and last day, null if the item cannot be placed, or a field error if the
 * end precedes the start.
 */
function placeOf(
  item: ViewItem,
  fields: readonly FieldDefinition[],
): { first: string; last: string } | FieldIssue | null {
  const values = fields.map((field) => valueOf(item, field.name));
  const [only] = values;
  if (values.length === 1 && only?.kind === "date-range") return daysOf(only);
  const written: string[] = [];
  for (const value of values) {
    if (value.kind === "date") written.push(value.date);
    else if (value.kind === "date-time") written.push(value.dateTime);
    // A blank date lets the other date stand alone. An invalid date leaves the whole item undated.
    else if (value.kind !== "empty") return null;
  }
  const [start, end = null] = written;
  if (start === undefined) return null;
  if (end !== null && isBefore(end, start)) {
    const [from, to] = fields;
    return fieldIssue(to!.name, `\`${to!.name}\` is before \`${from!.name}\`.`);
  }
  return daysOf({ start, end });
}

/** Keep undated items and any dated item that overlaps the requested days. */
function placeItems<Item extends ViewItem>(
  items: readonly Item[],
  fields: readonly FieldDefinition[],
  days: RunViewOptions["days"],
): { items: Item[]; dates: ViewDates } {
  const kept: Item[] = [];
  const dates: ViewDates = { fields: fields.map((field) => field.name), placed: [], undated: [] };
  for (const item of items) {
    const place = placeOf(item, fields);
    if (place === null) {
      kept.push(item);
      dates.undated.push(item.path);
    } else if ("message" in place) {
      kept.push({ ...item, issues: [...(item.issues ?? []), place] });
      dates.undated.push(item.path);
    } else if (!days || (place.first <= days.last && place.last >= days.first)) {
      kept.push(item);
      dates.placed.push({ path: item.path, ...place });
    }
  }
  return { items: kept, dates };
}

/** The fields a calendar or a timeline places its items by, or null when it has none. */
function dateFields(view: CollectionView, fields: readonly FieldDefinition[]) {
  if (view.layout === "timeline") return timelineFields(view, fields);
  const field = view.layout === "calendar" ? calendarField(view, fields) : null;
  return field && [field];
}

/** `view` run over `items`, with `fields` as the Collection defines them. */
export function runView<Item extends ViewItem>(
  view: CollectionView,
  fields: readonly FieldDefinition[],
  items: readonly Item[],
  options: RunViewOptions,
): ViewRun<Item> {
  checkRunOptions(options);
  const { filter } = view;
  const kept =
    filter === null ? [...items] : items.filter((item) => matches(item, filter, fields, options));
  const sorted = sortItems(kept, view, fields);
  const placedBy = dateFields(view, fields);
  const placed =
    placedBy === null ? { items: sorted, dates: null } : placeItems(sorted, placedBy, options.days);
  const field = groupField(view, fields);
  return {
    items: placed.items,
    group: field === null ? null : { field: field.name, groups: groupItems(field, placed.items) },
    needsGroupField: field === null && view.layout === "board",
    dates: placed.dates,
    needsDateField: placedBy === null && (view.layout === "calendar" || view.layout === "timeline"),
  };
}
