import type {
  Collection,
  CollectionAnswer,
  CollectionAnswerField,
  CollectionAnswerItem,
  CollectionChange,
  CollectionBlockUpdate,
  CollectionChangeOutcome,
  CollectionView,
  CollectionItem,
  CollectionViewRun,
  FilterCondition,
  FilterGroup,
  PageCard,
  PlacedItem,
  SkippedItem,
  ViewDates,
  ViewGroup,
  ViewLayout,
  ViewRun,
  ViewSort,
} from "@nido/core/fields-contract";
import { isRecord } from "@nido/ui";
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { parentPath } from "@/lib/nest-path";
import { markPosition, positionOf } from "./answer-positions";
import { apiGetLabelled } from "./api-client";
import { isString } from "./api-guards";
import { keepReadings, nestPath, readItems } from "./content-queries";
import {
  isArrayOf,
  isFieldChoice,
  isFieldDefinition,
  isFieldIssue,
  isFieldValue,
  isRefusal,
  sendFromStart,
  type PageStart,
} from "./page-field-queries";

type ViewAsked = {
  /** The view's name; null for the Collection's first view. */
  view: string | null;
  /** The reader's date, `YYYY-MM-DD`, that "today" and "this week" mean. */
  today: string;
};

/**
 * Under the Nest, beside its other answers about a path, so a change to the Collection's page or
 * an item reads the view again.
 */
export const collectionKeys = {
  /** Every view of the Collection at `path`. */
  views: (nestId: string, path: string): readonly ["nest", string, "collection", string] => [
    "nest",
    nestId,
    "collection",
    path,
  ],
  view: (
    nestId: string,
    path: string,
    { view, today }: ViewAsked,
  ): readonly ["nest", string, "collection", string, ViewAsked] => [
    "nest",
    nestId,
    "collection",
    path,
    { view, today },
  ],
};

/** The reader's date for `date`, `YYYY-MM-DD`, in their own time zone, not the server's. */
export function localDay(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const isStringOrNull = (value: unknown): value is string | null =>
  value === null || isString(value);

function isFilterCondition(value: unknown): value is FilterCondition {
  return (
    isRecord(value) &&
    isString(value.field) &&
    ["is", "is-not", "has", "in-group", "not-in-group"].includes(String(value.op)) &&
    ["string", "number", "boolean"].includes(typeof value.value)
  );
}

function isFilterGroup(value: unknown): value is FilterGroup {
  return (
    isRecord(value) &&
    (value.match === "all" || value.match === "any") &&
    isArrayOf(value.parts, (part: unknown): part is FilterCondition | FilterGroup =>
      isRecord(part) && "match" in part ? isFilterGroup(part) : isFilterCondition(part),
    )
  );
}

const isViewSort = (value: unknown): value is ViewSort =>
  isRecord(value) &&
  isString(value.field) &&
  (value.order === "ascending" || value.order === "descending");

/** Each layout, keyed so that one added to Core's must be added here. */
const LAYOUTS: Record<ViewLayout, true> = {
  list: true,
  table: true,
  board: true,
  calendar: true,
  timeline: true,
  gallery: true,
};

function isCollectionView(value: unknown): value is CollectionView {
  return (
    isRecord(value) &&
    isString(value.name) &&
    Object.hasOwn(LAYOUTS, String(value.layout)) &&
    (value.filter === null || isFilterGroup(value.filter)) &&
    isArrayOf(value.sort, isViewSort) &&
    isStringOrNull(value.group) &&
    (value.hiddenGroups === undefined || isArrayOf(value.hiddenGroups, isStringOrNull)) &&
    isArrayOf(value.show, isString) &&
    (value.checkbox === undefined || typeof value.checkbox === "boolean") &&
    (value.date === undefined || isString(value.date)) &&
    (value.dates === undefined || isArrayOf(value.dates, isString)) &&
    (value.picture === undefined || value.picture === false)
  );
}

function isCollection(value: unknown): value is Collection {
  return (
    isRecord(value) &&
    isArrayOf(value.fields, isFieldDefinition) &&
    isArrayOf(value.views, isCollectionView) &&
    isArrayOf(value.issues, isFieldIssue)
  );
}

const isAnswerField = (value: unknown): value is CollectionAnswerField =>
  isRecord(value) &&
  isString(value.name) &&
  (value.definition === undefined || isFieldDefinition(value.definition)) &&
  isFieldValue(value.value);

const isPageCard = (value: unknown): value is PageCard =>
  isRecord(value) && isStringOrNull(value.picture) && isStringOrNull(value.text);

function isAnswerItem(value: unknown): value is CollectionAnswerItem {
  return (
    isRecord(value) &&
    isString(value.path) &&
    isString(value.title) &&
    isArrayOf(value.fields, isAnswerField) &&
    isString(value.name) &&
    isStringOrNull(value.id) &&
    (value.representation === "page-container" || value.representation === "standalone-markdown") &&
    (value.collectionLayout === undefined ||
      Object.hasOwn(LAYOUTS, String(value.collectionLayout))) &&
    isArrayOf(value.issues, isFieldIssue) &&
    (value.card === undefined || isPageCard(value.card)) &&
    typeof value.cut === "boolean"
  );
}

const isViewGroup = (value: unknown): value is ViewGroup =>
  isRecord(value) &&
  isStringOrNull(value.value) &&
  (value.choice === null || isFieldChoice(value.choice)) &&
  typeof value.listed === "boolean" &&
  isArrayOf(value.paths, isString);

const isPlacedItem = (value: unknown): value is PlacedItem =>
  isRecord(value) && isString(value.path) && isString(value.first) && isString(value.last);

const isViewDates = (value: unknown): value is ViewDates =>
  isRecord(value) &&
  isArrayOf(value.fields, isString) &&
  isArrayOf(value.placed, isPlacedItem) &&
  isArrayOf(value.undated, isString);

export function isCollectionAnswer(value: unknown): value is CollectionAnswer {
  if (!isRecord(value) || !isRecord(value.run)) return false;
  const { items, group, needsGroupField, dates, needsDateField } = value.run;
  return (
    (value.collection === null || isCollection(value.collection)) &&
    isArrayOf(value.views, isCollectionView) &&
    isCollectionView(value.view) &&
    isArrayOf(items, isAnswerItem) &&
    (group === null ||
      (isRecord(group) && isString(group.field) && isArrayOf(group.groups, isViewGroup))) &&
    typeof needsGroupField === "boolean" &&
    (dates === null || isViewDates(dates)) &&
    typeof needsDateField === "boolean" &&
    isArrayOf(value.issues, isFieldIssue)
  );
}

/** An item as a view shows it. `cut` says that some of its values didn't come in full. */
export type ViewItem = CollectionItem & { cut?: boolean };

/** A view run over its items, as the Web app shows it. */
export type CollectionRun = Omit<CollectionViewRun, "run"> & { run: ViewRun<ViewItem> };

/**
 * The view with each item's fields whole: the answer has the Collection's definitions once, which
 * its items then share.
 */
function viewRunOf(answer: CollectionAnswer): CollectionRun {
  const shared = new Map(answer.collection?.fields.map((field) => [field.name, field]));
  const items = answer.run.items.map((item) => ({
    ...item,
    fields: item.fields.map(({ name, definition, value }) => ({
      name,
      definition: shared.get(name) ?? definition ?? null,
      value,
    })),
  }));
  return markPosition({ ...answer, run: { ...answer.run, items } }, positionOf(answer));
}

const isSkippedItem = (value: unknown): value is SkippedItem =>
  isRecord(value) && isString(value.path) && isString(value.reason);

const isBlockUpdate = (value: unknown): value is CollectionBlockUpdate =>
  isRecord(value) &&
  isArrayOf(value.updated, isString) &&
  isArrayOf(value.skipped, isSkippedItem) &&
  typeof value.checked === "boolean";

export function isCollectionChangeOutcome(value: unknown): value is CollectionChangeOutcome {
  if (!isRecord(value)) return false;
  switch (value.status) {
    case "saved":
      return (
        isString(value.text) &&
        isString(value.revision) &&
        isArrayOf(value.issues, isFieldIssue) &&
        isStringOrNull(value.view) &&
        isArrayOf(value.skipped, isSkippedItem) &&
        (value.blocks === null || isBlockUpdate(value.blocks))
      );
    case "refused":
      return value.reason === "bad-view" ? isArrayOf(value.issues, isFieldIssue) : isRefusal(value);
    case "items-read-only":
    case "items-have-choice":
      return isArrayOf(value.paths, isString);
    case "send-start-text":
    case "start-text-mismatch":
    case "field-changed":
    case "changed-again":
    case "read-only":
    case "not-permitted":
      return true;
    default:
      return false;
  }
}

/**
 * Read the Collection at `path`, a page folder, with a view run over its items on the reader's
 * `today`: its first view, or the one named. A page that isn't a Collection yet answers its one
 * table view.
 */
export function useCollectionView(
  nestId: string,
  path: string,
  asked: ViewAsked,
  { enabled = true, id = null }: { enabled?: boolean; id?: string | null } = {},
) {
  return useQuery({
    ...collectionViewQuery(nestId, path, asked, { id }),
    enabled,
    // Keep the previous result visible while another view of the same Collection loads, even after
    // a move if the Collection has an ID.
    placeholderData: (answer, query) =>
      query?.meta?.collection === (id ?? path) ? answer : undefined,
  });
}

/** A Collection's view, as `useCollectionView` reads it, for an open that starts at once. */
export function collectionViewQuery(
  nestId: string,
  path: string,
  asked: ViewAsked,
  { id = null }: { id?: string | null } = {},
) {
  const query: Record<string, string> = { path, today: asked.today };
  if (asked.view !== null) query.view = asked.view;
  return queryOptions({
    queryKey: collectionKeys.view(nestId, path, asked),
    meta: { collection: id ?? path },
    queryFn: ({ signal }) =>
      readItems(
        apiGetLabelled(nestPath(nestId, "/items/collection", query), isCollectionAnswer, {
          signal,
        }).then(({ body, label }) => ({ body: viewRunOf(body), label })),
      ),
    structuralSharing: keepReadings,
  });
}

/**
 * Changes the Collection at `start.path`: its views, or its fields, which a rename or removal
 * writes into each item too. Answers Core's answer, a refusal included; `items-read-only` lists the
 * items to ask about before the same change with `saveAnyway`. On `items-have-choice`, show the
 * affected page count. Retry with `removeFromItems: true` only after confirmation.
 */
export function useChangeCollection(nestId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      start,
      change,
      removeFromItems,
    }: {
      start: PageStart;
      change: CollectionChange;
      /** Remove the choice from pages that use it only after confirmation. */
      removeFromItems?: boolean;
    }) =>
      sendFromStart(
        nestPath(nestId, "/items/collection/change"),
        start,
        { change, removeFromItems },
        isCollectionChangeOutcome,
      ),
    // Its views, and the fields of its page and its items, which a field's change rewrites.
    onSuccess: (answer, { start: { path } }) =>
      answer.status === "saved"
        ? client.invalidateQueries({
            predicate: ({ queryKey: [scope, keyNestId, kind, keyPath] }) =>
              scope === "nest" &&
              keyNestId === nestId &&
              ((kind === "collection" && keyPath === path) ||
                (kind === "fields" && (keyPath === path || parentPath(String(keyPath)) === path))),
          })
        : undefined,
  });
}
