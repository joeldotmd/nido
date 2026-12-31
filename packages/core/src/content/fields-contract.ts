// Web imports only types from this file, so Core code stays out of the browser bundle.
// We define the results of file changes here because importing those types directly
// would pull in server types. fields-contract.test.ts checks that these definitions
// match Core's.

import type { CollectionView, ViewLayout } from "./fields/collection-views.js";
import type { Collection } from "./fields/collection.js";
import type {
  FieldDefinition,
  FieldIssue,
  FieldShow,
  FieldType,
  StatusGroup,
} from "./fields/field-definitions.js";
import type { FieldValue, PageField } from "./fields/page-fields.js";
import type { ViewItem, ViewRun } from "./fields/view-run.js";
import type { FrontmatterEditRefusal } from "./frontmatter-edit.js";

export type {
  CollectionView,
  FilterCondition,
  FilterGroup,
  FilterOp,
  RelativeDate,
  ViewLayout,
  ViewSort,
} from "./fields/collection-views.js";
export type { Collection } from "./fields/collection.js";
export type {
  FieldChoice,
  FieldDefinition,
  FieldIssue,
  FieldShow,
  FieldType,
  StatusGroup,
} from "./fields/field-definitions.js";
export type { FieldValue, PageField } from "./fields/page-fields.js";
export type { PlacedItem, ViewDates, ViewGroup, ViewItem, ViewRun } from "./fields/view-run.js";
export type { FrontmatterEditRefusal, FrontmatterValue } from "./frontmatter-edit.js";

/** Why a write didn't happen, as a page save answers. */
export type PageWriteFailure =
  { status: "changed-again" } | { status: "read-only" } | { status: "not-permitted" };

/**
 * A page's fields, and the file's revision. `collection` is
 * the one the page is an item of, with the names of the fields it defines.
 */
export type PageFieldsAt = {
  revision: string;
  fields: PageField[];
  collection: { path: string; title: string; fields: string[] } | null;
  issues: FieldIssue[];
};

/**
 * `GET /v1/nests/:nestId/items/fields`'s answer. `cut` is true when the page has more than one
 * answer holds: a value or definition is null in its place, or an issue is left out.
 */
export type PageFieldsAnswer = PageFieldsAt & { cut: boolean };

/**
 * `POST /v1/nests/:nestId/items/fields/value`'s answer. `added` are the choices the value had that
 * its field didn't list, now added to it, even when the value itself wasn't saved; `paths` the
 * files that are read-only.
 */
export type PageFieldSaveOutcome =
  | { status: "saved"; text: string; revision: string; added: string[] }
  | { status: "send-start-text"; added: string[] }
  | { status: "start-text-mismatch" }
  | { status: "field-changed"; added: string[] }
  | {
      status: "refused";
      reason: FrontmatterEditRefusal | "not-a-field" | "doesnt-fit" | "collection-unreadable";
    }
  | { status: "read-only"; paths: string[] }
  | Exclude<PageWriteFailure, { status: "read-only" }>;

export type FieldChoiceInput = { name: string; group?: StatusGroup | null; color?: string | null };

/** A change to a page's own field, or to a Collection's. */
export type PageFieldChange =
  | {
      kind: "add";
      name: string;
      type: FieldType;
      choices?: FieldChoiceInput[];
      show?: FieldShow | null;
    }
  | { kind: "rename"; name: string; to: string }
  | { kind: "remove"; name: string }
  | { kind: "type"; name: string; type: FieldType }
  | { kind: "choices"; name: string; choices: FieldChoiceInput[] }
  | { kind: "rename-choice"; name: string; choice: string; to: string }
  | { kind: "remove-choice"; name: string; choice: string }
  | { kind: "show"; name: string; show: FieldShow | null };

export type PageFieldChangeRefusal =
  | FrontmatterEditRefusal
  | "not-a-field"
  | "bad-name"
  | "name-taken"
  | "no-such-field"
  | "no-such-choice"
  | "collection-field"
  | "choices"
  | "bad-change"
  | "collection-unreadable";

/**
 * An entry in a field's `choices` that can't be read as a choice: its place from 0, or null when
 * the choices aren't a list, and its name or text, or null when it has none.
 */
export type UnreadableChoice = { place: number | null; text: string | null };

/** `POST /v1/nests/:nestId/items/fields/change`'s answer. */
export type PageFieldChangeOutcome =
  | { status: "saved"; text: string; revision: string; issues: FieldIssue[] }
  | { status: "send-start-text" }
  | { status: "start-text-mismatch" }
  | { status: "field-changed" }
  | { status: "refused"; reason: PageFieldChangeRefusal }
  | { status: "refused"; reason: "unreadable-choice"; entry: UnreadableChoice }
  | PageWriteFailure;

/**
 * A picture path relative to the Nest root or the opening words of the page. Both are null for an
 * empty card.
 */
export type PageCard = { picture: string | null; text: string | null };

/** An item of a Collection, as a view lists it. */
export interface CollectionItem extends ViewItem {
  name: string;
  id: string | null;
  representation: "page-container" | "standalone-markdown";
  /** For an item that's a Collection itself, and not a project: its first view's layout. */
  collectionLayout?: ViewLayout;
  issues: FieldIssue[];
  /** Only gallery views with pictures enabled include this card. */
  card?: PageCard;
}

/** A Collection with one of its views run. */
export interface CollectionViewRun {
  collection: Collection | null;
  views: CollectionView[];
  view: CollectionView;
  run: ViewRun<CollectionItem>;
  issues: FieldIssue[];
}

/**
 * An item's field as the route sends it. `definition` is there only for a field the item's own page
 * defines; `collection.fields` has the Collection's, once for all items. A field in neither has no
 * type.
 */
export type CollectionAnswerField = {
  name: string;
  definition?: FieldDefinition;
  value: FieldValue;
};

export type CollectionAnswerItem = Omit<CollectionItem, "fields"> & {
  fields: CollectionAnswerField[];
  /** True when the item has more than one answer holds, as in `PageFieldsAnswer`. */
  cut: boolean;
};

/** `GET /v1/nests/:nestId/items/collection`'s answer. */
export type CollectionAnswer = Omit<CollectionViewRun, "run"> & {
  run: Omit<ViewRun<CollectionItem>, "items"> & { items: CollectionAnswerItem[] };
};

export type CollectionViewInput = Pick<CollectionView, "name" | "layout"> &
  Omit<ViewSettings, "layout">;

export type ViewSettings = Partial<
  Pick<
    CollectionView,
    "layout" | "filter" | "sort" | "group" | "hiddenGroups" | "show" | "checkbox" | "dates"
  >
> & { date?: string | null; picture?: boolean };

/** A change to a Collection's views or fields. */
export type CollectionChange =
  | { kind: "add-view"; view: CollectionViewInput }
  | { kind: "rename-view"; name: string; to: string }
  | { kind: "remove-view"; name: string }
  | { kind: "order-views"; names: string[] }
  | { kind: "view"; name: string; settings: ViewSettings }
  | { kind: "field"; change: PageFieldChange };

export type CollectionChangeRefusal =
  PageFieldChangeRefusal | "not-a-page-folder" | "no-such-view" | "view-order";

/** An item that has the renamed or removed field or choice but couldn't be rewritten, and why. */
export type SkippedItem = {
  path: string;
  reason: FrontmatterEditRefusal | PageWriteFailure["status"] | "has-choice" | "failed";
};

/** A page with a collection block that lists the changed view but couldn't be written, and why. */
export type SkippedBlockPage = { path: string; reason: PageWriteFailure["status"] | "failed" };

/** The blocks in other pages that list a renamed or removed view, as updated after the change. */
export type CollectionBlockUpdate = {
  /** The pages written, sorted by path. */
  updated: string[];
  skipped: SkippedBlockPage[];
  /** False when the Nest's pages couldn't be read for blocks, so none was looked at. */
  checked: boolean;
};

/**
 * `POST /v1/nests/:nestId/items/collection/change`'s answer. `blocks` is null for a change that
 * neither renames nor removes a view.
 */
export type CollectionChangeOutcome =
  | {
      status: "saved";
      text: string;
      revision: string;
      issues: FieldIssue[];
      view: string | null;
      skipped: SkippedItem[];
      blocks: CollectionBlockUpdate | null;
    }
  | { status: "send-start-text" }
  | { status: "start-text-mismatch" }
  | { status: "field-changed" }
  | { status: "refused"; reason: CollectionChangeRefusal }
  | { status: "refused"; reason: "unreadable-choice"; entry: UnreadableChoice }
  | { status: "refused"; reason: "bad-view"; issues: FieldIssue[] }
  | { status: "items-read-only"; paths: string[] }
  | { status: "items-have-choice"; paths: string[] }
  | PageWriteFailure;
