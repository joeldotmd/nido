import { isPlainObject } from "../../settings/settings-evaluate.js";
import { readCollectionViews, type CollectionView } from "./collection-views.js";
import {
  fieldIssue,
  nidoBlock,
  readFieldDefinitions,
  UNKNOWN_SCHEMA,
  type FieldDefinition,
  type FieldIssue,
} from "./field-definitions.js";
import { ReadLimit } from "./read-limit.js";
import { Spelling, type Frontmatter } from "./spelling.js";

/** A Collection's fields and views, from its own page's `nido.collection`. */
export interface Collection {
  fields: FieldDefinition[];
  views: CollectionView[];
  issues: FieldIssue[];
}

/**
 * The Collection that a page's parsed frontmatter makes it, or null for a page that isn't
 * one. A page is a Collection once its `nido:` has a `collection` key.
 */
export function readCollection(page: Frontmatter): Collection | null {
  return readCollectionAndCut(page).collection;
}

/**
 * Set `cut` if the read limit stops us before we finish reading the fields.
 * A field missing from the result may still have a type in the Collection.
 */
export function readCollectionAndCut(page: Frontmatter): {
  collection: Collection | null;
  cut: boolean;
} {
  const whole = (collection: Collection | null) => ({ collection, cut: false });
  const nido = nidoBlock(page.data);
  if (nido === null || !Object.hasOwn(nido.block, "collection")) return whole(null);
  const unread = (message: string) =>
    whole({ fields: [], views: [], issues: [fieldIssue(null, message)] });
  if (!nido.known) return unread(UNKNOWN_SCHEMA);
  const { collection } = nido.block;
  if (collection === null) return whole({ fields: [], views: [], issues: [] });
  if (!isPlainObject(collection))
    return unread("The page's `collection` isn't a list of settings.");
  const spelling = new Spelling(page);
  const limit = new ReadLimit(page);
  const fields = readFieldDefinitions(collection.fields, "Collection", spelling, limit);
  const cut = limit.reached;
  const views = readCollectionViews(collection.views, fields.fields, spelling, limit);
  return {
    collection: {
      fields: fields.fields,
      views: views.views,
      issues: limit.listed([...fields.issues, ...views.issues], "fields and views"),
    },
    cut,
  };
}
