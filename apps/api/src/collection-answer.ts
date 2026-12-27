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
 * Limit each item's fields and issues to about a million JSON characters.
 * YAML aliases can repeat a long value many times even in a small file.
 */
const MOST_PER_ITEM = 16 * 64 * 1024;

const isList = (value: object): value is unknown[] => Array.isArray(value);

/**
 * Replace circular references, Infinity and NaN with null, since JSON has none
 * of them. Once the item reaches its limit, use null for further values and
 * omit any remaining definitions and issues.
 * Both cases set `cut`. The response lists `shared` definitions once per Collection.
 */
function answerItem(
  item: CollectionItem,
  shared: ReadonlySet<FieldDefinition>,
): CollectionAnswerItem {
  let left = MOST_PER_ITEM;
  let replaced = false;
  // The lists and maps around the value being copied.
  const holders = new Set<object>();
  const copy = (value: unknown): unknown => {
    if (left < 0) return null;
    const isHolder = typeof value === "object" && value !== null;
    // Count a comma and the JSON value. For lists and maps, count only the brackets
    // or braces here. We count the contents as we copy them.
    left -= 1 + (isHolder ? 2 : JSON.stringify(value).length);
    if (left < 0) return null;
    if (typeof value === "number" && !Number.isFinite(value)) {
      replaced = true;
      return null;
    }
    if (!isHolder) return value;
    if (holders.has(value)) {
      replaced = true;
      return null;
    }
    holders.add(value);
    const copied = isList(value)
      ? value.map(copy)
      : Object.fromEntries(
          Object.entries(value).map(([key, inside]) => {
            left -= 1 + JSON.stringify(key).length;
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
  const issues = item.issues.filter(fits);
  return { ...item, fields, issues, cut: replaced || left < 0 };
}

/** `read` as the route answers it. */
export function collectionAnswer(read: CollectionViewRun): CollectionAnswer {
  const shared = new Set(read.collection?.fields);
  const items = read.run.items.map((item) => answerItem(item, shared));
  return { ...read, run: { ...read.run, items } };
}
