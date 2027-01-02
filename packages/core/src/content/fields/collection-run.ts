// Reads a Collection's items and runs one of its views over them. A Collection's items are the
// pages in its folder, one-file (`Tasks/fix-login.md`) or folder (`Tasks/fix-login/page.md`). A
// page with pages inside that isn't a Collection yet runs the same way, with one table view, for
// Collection mode. Reading only: nothing here writes.

import { join, posix, relative, resolve, sep } from "node:path";
import { nodeFileSystem } from "../../filesystem/filesystem.js";
import { parseFrontmatter } from "../../utils/frontmatter.js";
import type { ItemSummary } from "../content-contract.js";
import { hasGitMarker } from "../git-repository.js";
import type { HiddenRules } from "../hidden-rules.js";
import type { IdMap } from "../id-map.js";
import { listItems, type ListItemsFileSystem } from "../listing.js";
import { readPageCard, type PageCard } from "../page-card.js";
import { readStart } from "../page-head-cache.js";
import { readFolder } from "../traversal.js";
import { ContentInspectError } from "../types.js";
import { readCollection, type Collection } from "./collection.js";
import type { CollectionView, ViewLayout } from "./collection-views.js";
import { fieldIssue, type FieldDefinition, type FieldIssue } from "./field-definitions.js";
import { readPageFields, type PageField } from "./page-fields.js";
import { checkRunOptions, collator, runView, type ViewItem, type ViewRun } from "./view-run.js";

export interface CollectionItem extends ViewItem {
  /** File or folder name, with extension. */
  name: string;
  /** The item's ID when it has one already. Reading never makes one. */
  id: string | null;
  representation: "page-container" | "standalone-markdown";
  /** For an item that's a Collection itself, and not a project: its first view's layout. */
  collectionLayout?: ViewLayout;
  /** What in its fields can't be read. */
  issues: FieldIssue[];
  /** Picture or text preview. Only galleries with pictures enabled include this card. */
  card?: PageCard;
}

export interface CollectionViewRun {
  /** The Collection, or null for a page that isn't one yet. */
  collection: Collection | null;
  /** The views to offer: the Collection's, or the one table view. */
  views: CollectionView[];
  /** The view that ran. */
  view: CollectionView;
  run: ViewRun<CollectionItem>;
  /** Why the Collection's own fields and views can't be read; empty when they can. */
  issues: FieldIssue[];
}

export type CollectionRunErrorCode = "not-a-page" | "unknown-view" | "invalid-option";

export class CollectionRunError extends Error {
  readonly code: CollectionRunErrorCode;

  constructor(code: CollectionRunErrorCode, message: string) {
    super(message);
    this.name = "CollectionRunError";
    this.code = code;
  }
}

export interface RunCollectionViewOptions {
  /** The view's name; the first view without one. */
  view?: string;
  /** The day it runs on, as `2027-01-14`; today in the machine's time zone without one. */
  today?: string;
  /** The day `this-week` starts on, 0 for Sunday to 6; Monday without one. */
  weekStartsOn?: number;
  /** First and last days to include on a calendar or timeline. Omit `days` to include all dates. */
  days?: { first: string; last: string };
  /** Which items to leave out, as a listing hides them. Defaults to `DEFAULT_HIDDEN_RULES`. */
  hidden?: HiddenRules;
  /** Each ID's owner. With it, a copy that isn't its ID's owner comes without the ID. */
  idMap?: IdMap;
  fs?: ListItemsFileSystem;
}

/** Today in the machine's time zone, as `2027-01-14`. */
function localToday(): string {
  const now = new Date();
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

type Problem = "unreadable" | "too-long";

/** Why a page's `what` aren't read, for its frontmatter's `problem`. */
function problemMessage(problem: Problem, what: string): string {
  return problem === "unreadable"
    ? `The page's frontmatter can't be read, so its ${what} aren't either.`
    : `The page's frontmatter is longer than 64 KiB, so its ${what} aren't read.`;
}

// The frontmatter's opening and closing lines, as the head reader finds them.
const OPENING = /^\uFEFF?---[ \t]*\r?\n/;
const CLOSING = /\r?\n---[ \t]*\r?\n/;

type Frontmatter = { data: unknown; matter: string } | { problem: Problem };

/**
 * A page's frontmatter, read from at most its first 64 KiB, as a listing reads its head. A page
 * with none has no fields. Null when the file went away after the listing.
 */
async function readFrontmatter(path: string, fs: ListItemsFileSystem): Promise<Frontmatter | null> {
  const start = await readStart(path, fs).catch(() => null);
  if (start === null) return null;
  const { text, complete } = start;
  if (!OPENING.test(text)) return { data: {}, matter: "" };
  if (!complete && !CLOSING.test(text)) return { problem: "too-long" };
  try {
    const { data, matter } = parseFrontmatter(text);
    return { data, matter };
  } catch {
    return { problem: "unreadable" };
  }
}

/**
 * The one table view a page with pages inside shows before it's a Collection: every field, in the
 * order the rows first have them.
 */
function tableView(
  fields: readonly FieldDefinition[],
  items: readonly CollectionItem[],
): CollectionView {
  const show = fields.map((field) => field.name);
  for (const item of [...items].sort((a, b) => collator.compare(a.title, b.title))) {
    for (const field of item.fields) if (!show.includes(field.name)) show.push(field.name);
  }
  return { name: "All", layout: "table", filter: null, sort: [], group: null, show };
}

/** Whether an entry in a Collection's listing is one of its items: the Pages in its folder. */
function isItem(kind: string, hidden: ItemSummary["hidden"]): boolean {
  // With `showHidden`, the listing has the Collection's own `page.md` too, which isn't an item.
  return kind === "page" && hidden.revealedBy !== "implementation";
}

/** How many items the view of the Collection at `path` starts from, counted without reading them. */
export async function countCollectionItems(
  nestRoot: string,
  path: string,
  { hidden, fs = nodeFileSystem }: Pick<RunCollectionViewOptions, "hidden" | "fs"> = {},
): Promise<number> {
  const isRepositoryRoot = (folder: string) => hasGitMarker(folder, fs);
  const options = { fs, isRepositoryRoot, hidden };
  const { entries } = await readFolder(resolve(nestRoot), path, options, async (listed) =>
    "kind" in listed.entry && isItem(listed.entry.kind, listed.hidden) ? true : null,
  );
  return entries.length;
}

/**
 * Runs the view named `options.view` of the Collection at `path`, a page folder's Nest-relative
 * path. Throws `CollectionRunError` with `not-a-page` for anything else there but a page folder,
 * and `unknown-view` for a view the Collection doesn't have; with nothing there, the listing's
 * `ContentInspectError` `not-found`.
 */
export async function runCollectionView(
  nestRoot: string,
  path: string,
  options: RunCollectionViewOptions = {},
): Promise<CollectionViewRun> {
  const fs = options.fs ?? nodeFileSystem;
  const runOptions = {
    today: options.today ?? localToday(),
    weekStartsOn: options.weekStartsOn,
    days: options.days,
  };
  try {
    checkRunOptions(runOptions);
  } catch (error) {
    if (error instanceof RangeError) throw new CollectionRunError("invalid-option", error.message);
    throw error;
  }
  const root = resolve(nestRoot);
  const listing = await listItems(root, path, {
    fs,
    hidden: options.hidden,
    idMap: options.idMap,
  }).catch((error: unknown) => {
    // Nothing there stays the listing's own `not-found`, so a reader can tell it went away.
    if (error instanceof ContentInspectError && error.code !== "not-found") {
      throw new CollectionRunError("not-a-page", error.message);
    }
    throw error;
  });
  const { parent } = listing;
  // A page folder's `page.md` lists as its folder; only the folder's own path runs it.
  // The Nest's top folder is `.`, as a listing has it.
  const asked = relative(root, resolve(root, path)).split(sep).join("/") || ".";
  if (
    parent.kind !== "page" ||
    parent.pageRepresentation !== "page-container" ||
    asked !== parent.path
  ) {
    throw new CollectionRunError("not-a-page", `"${path}" isn't a page with pages inside it.`);
  }
  const own = await readFrontmatter(join(root, parent.path, "page.md"), fs);
  const collection = own === null || "problem" in own ? null : readCollection(own);
  const issues =
    own !== null && "problem" in own
      ? [fieldIssue(null, problemMessage(own.problem, "fields and views"))]
      : [];

  const items: CollectionItem[] = [];
  for (const summary of listing.items) {
    const representation = summary.pageRepresentation;
    if (!representation || !isItem(summary.kind, summary.hidden)) continue;
    const pagePath =
      representation === "page-container" ? posix.join(summary.path, "page.md") : summary.path;
    const page = await readFrontmatter(join(root, pagePath), fs);
    if (page === null) continue;
    const problem = "problem" in page ? page.problem : null;
    const read = readPageFields("problem" in page ? { data: {}, matter: "" } : page, collection);
    items.push({
      path: summary.path,
      name: summary.name,
      id: summary.id,
      representation,
      collectionLayout: summary.role === "project" ? undefined : summary.collectionLayout,
      // The listing's title; a one-file page outside any Collection has none and shows its name.
      title: summary.title ?? summary.name,
      fields: read.fields,
      issues:
        problem === null ? read.issues : [fieldIssue(null, problemMessage(problem, "fields"))],
    });
  }

  const fields = collection?.fields ?? [];
  const views =
    collection !== null && collection.views.length > 0
      ? collection.views
      : [tableView(fields, items)];
  const view =
    options.view === undefined ? views[0]! : views.find((known) => known.name === options.view);
  if (view === undefined) {
    throw new CollectionRunError(
      "unknown-view",
      `The Collection has no view named “${options.view}”.`,
    );
  }
  const run = runView(view, fields, items, runOptions);
  // Only a gallery reads the pages' text, and only for the items it shows.
  if (view.layout === "gallery" && view.picture !== false) {
    const cards: CollectionItem[] = [];
    for (const item of run.items) {
      cards.push({ ...item, card: await readPageCard(root, item, { idMap: options.idMap, fs }) });
    }
    run.items = cards;
  }
  return { collection, views, view, run, issues };
}
