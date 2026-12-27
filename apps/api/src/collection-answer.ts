import type {
  CollectionItem,
  CollectionViewRun,
  FieldDefinition,
  FieldValue,
  ViewRun,
} from "@nido/core";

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
};

/** What `GET /v1/nests/:nestId/items/collection` answers. */
export type CollectionAnswer = Omit<CollectionViewRun, "run"> & {
  run: Omit<ViewRun<CollectionItem>, "items"> & { items: CollectionAnswerItem[] };
};

/**
 * How much one item can add to an answer, in values and characters. Core reads at most the first
 * 64 KiB of a page, so what a page writes out itself always fits; only aliases can go past it.
 */
const MOST_PER_ITEM = 16 * 64 * 1024;

const isList = (value: object): value is unknown[] => Array.isArray(value);

/**
 * `item` as JSON can hold it. A YAML alias can put a list or a map inside itself, which JSON can't
 * write, or use a value again and again until a few lines fill the memory. So a value is null where
 * it holds itself, and one budget covers all the item's fields and issues: past it, values are null,
 * and definitions and issues are left out. `shared` are the Collection's own definitions, which
 * the answer has once.
 */
function answerItem(
  item: CollectionItem,
  shared: ReadonlySet<FieldDefinition>,
): CollectionAnswerItem {
  let left = MOST_PER_ITEM;
  // The lists and maps around the value being copied.
  const holders = new Set<object>();
  const copy = (value: unknown): unknown => {
    if (left < 0) return null;
    left -= typeof value === "string" ? 1 + value.length : 1;
    if (left < 0) return null;
    if (typeof value !== "object" || value === null) return value;
    if (holders.has(value)) return null;
    holders.add(value);
    const copied = isList(value)
      ? value.map(copy)
      : Object.fromEntries(
          Object.entries(value).map(([key, inside]) => {
            left -= key.length;
            return [key, copy(inside)];
          }),
        );
    holders.delete(value);
    return copied;
  };
  /** Whether all of `value`, which can't hold itself, fits in what's left. */
  const fits = (value: unknown): boolean => {
    copy(value);
    return left >= 0;
  };

  const fields = item.fields.map(({ name, definition, value }): CollectionAnswerField => {
    const own = definition !== null && !shared.has(definition) && fits(definition);
    const answered: FieldValue =
      value.kind === "written"
        ? { kind: "written", written: copy(value.written) }
        : fits(value)
          ? value
          : { kind: "written", written: null };
    return own ? { name, definition, value: answered } : { name, value: answered };
  });
  return { ...item, fields, issues: item.issues.filter(fits) };
}

/** `read` as the route answers it. */
export function collectionAnswer(read: CollectionViewRun): CollectionAnswer {
  const shared = new Set(read.collection?.fields);
  const items = read.run.items.map((item) => answerItem(item, shared));
  return { ...read, run: { ...read.run, items } };
}
