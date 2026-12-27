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
  const nido = nidoBlock(page.data);
  if (nido === null || !Object.hasOwn(nido.block, "collection")) return null;
  const unread = (message: string): Collection => ({
    fields: [],
    views: [],
    issues: [fieldIssue(null, message)],
  });
  if (!nido.known) return unread(UNKNOWN_SCHEMA);
  const { collection } = nido.block;
  if (collection === null) return { fields: [], views: [], issues: [] };
  if (!isPlainObject(collection))
    return unread("The page's `collection` isn't a list of settings.");
  const spelling = new Spelling(page);
  const limit = new ReadLimit(page);
  const fields = readFieldDefinitions(collection.fields, "Collection", spelling, limit);
  const views = readCollectionViews(collection.views, fields.fields, spelling, limit);
  return {
    fields: fields.fields,
    views: views.views,
    issues: limit.listed([...fields.issues, ...views.issues], "fields and views"),
  };
}
