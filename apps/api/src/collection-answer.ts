import type {
  CollectionItem,
  CollectionViewRun,
  FieldDefinition,
  FieldValue,
  ViewRun,
} from "@nido/core";
import { JsonBudget } from "./json-budget.js";

/**
 * An item's field. A field the Collection defines is only named: its definition is in the answer's
 * `collection.fields`, once for all items. `definition` is there only for a field the item's own
 * page defines and the Collection doesn't. A field with neither has no type.
 */
export type CollectionAnswerField = {
  name: string;
  definition?: FieldDefinition;
  value: FieldValue;
};

export type CollectionAnswerItem = Omit<CollectionItem, "fields"> & {
  fields: CollectionAnswerField[];
  /**
   * True if the API replaced a value with null or omitted an issue or one of the page's own field
   * definitions. A null in the original file does not set this flag.
   */
  cut: boolean;
};

/** What `GET /v1/nests/:nestId/items/collection` answers. */
export type CollectionAnswer = Omit<CollectionViewRun, "run"> & {
  run: Omit<ViewRun<CollectionItem>, "items"> & { items: CollectionAnswerItem[] };
};

/**
 * Each item has its own limit. Beyond it, return null for values and omit
 * remaining local definitions and issues. The response lists shared field
 * definitions once per Collection.
 */
function answerItem(
  item: CollectionItem,
  shared: ReadonlySet<FieldDefinition>,
): CollectionAnswerItem {
  const budget = new JsonBudget();
  // The card is always returned. Count it so the fields and the card together stay within the
  // limit.
  if (item.card) budget.fits(item.card);
  const fields = item.fields.map(({ name, definition, value }): CollectionAnswerField => {
    const own = definition !== null && !shared.has(definition) && budget.fits(definition);
    const answered = budget.fieldValue(value);
    return own ? { name, definition, value: answered } : { name, value: answered };
  });
  const issues = item.issues.filter((issue) => budget.fits(issue));
  return { ...item, fields, issues, cut: budget.cut };
}

/** `read` as the route answers it. */
export function collectionAnswer(read: CollectionViewRun): CollectionAnswer {
  const shared = new Set(read.collection?.fields);
  const items = read.run.items.map((item) => answerItem(item, shared));
  return { ...read, run: { ...read.run, items } };
}
