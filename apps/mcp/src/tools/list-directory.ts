import { stat } from "node:fs/promises";
import { basename } from "node:path";
import {
  DEFAULT_HIDDEN_RULES,
  DEFAULT_SORT_ORDER,
  isNidoName,
  listAction,
  listItems,
  runAction,
  type ItemSummary,
} from "@nido/core";
import { z } from "zod";
import { PageSchema, pageDetails } from "./page-details.js";
import { absolutePath, toolError, PlaceError, placeAt, type Place } from "./place.js";
import { defineTool } from "./tool.js";

const MAX_ENTRIES = 1_000;
/** Include dotfiles and ignored files. */
const SHOW_HIDDEN = { ...DEFAULT_HIDDEN_RULES, showHidden: true };

const EntrySchema = z.object({
  name: z.string(),
  type: z.enum(["directory", "file"]),
  page: PageSchema.optional(),
});
type Entry = z.output<typeof EntrySchema>;

type Listed = Pick<ItemSummary, "name" | "path"> & {
  kind: string;
  isFolder: boolean;
  page: Entry["page"] | null;
};

async function listedIn(place: Place): Promise<Listed[]> {
  if (place.inNest) {
    const { parent, items } = await listItems(place.folder, place.path, {
      hidden: SHOW_HIDDEN,
      includeRepositoryInternal: true,
    });
    return items.map((item) => ({
      ...item,
      isFolder: item.canContain,
      // The parent folder holds the page details for `page.md`.
      page: pageDetails(item.name === "page.md" ? parent : item),
    }));
  }
  const { entries } = await runAction(
    listAction,
    { path: place.path },
    { folder: place.folder, hidden: SHOW_HIDDEN, sortOrder: DEFAULT_SORT_ORDER },
  );
  return entries.map(({ entry }) => ({
    name: entry.name,
    path: entry.path,
    kind: "kind" in entry ? entry.kind : entry.entryKind,
    isFolder:
      "kind" in entry &&
      (entry.kind === "container" ||
        (entry.kind === "page" && entry.representation === "page-container")),
    page: null,
  }));
}

async function entryFor(place: Place, { name, path, kind, isFolder, page }: Listed) {
  const linksToFolder =
    kind === "symlink" &&
    (await stat(absolutePath(place, path)).then(
      (target) => target.isDirectory(),
      () => false,
    ));
  const entry: Entry = { name, type: isFolder || linksToFolder ? "directory" : "file" };
  if (page) entry.page = page;
  return entry;
}

export const listDirectoryTool = defineTool({
  name: "list_directory",
  description:
    "Give the folder's absolute path to list its immediate contents. In a Nest, each page entry includes its kind, title, and ID if available. If `truncated` is true, the list is incomplete.",
  input: z.strictObject({
    path: z.string(),
    maxEntries: z.int().min(1).max(MAX_ENTRIES).optional(),
  }),
  output: z.object({
    path: z.string(),
    entries: z.array(EntrySchema),
    totalEntries: z.number(),
    truncated: z.boolean(),
  }),
  run: async ({ path, maxEntries = MAX_ENTRIES }) => {
    try {
      const place = await placeAt(path);
      if (!place.isFolder)
        throw new PlaceError("the path points to a file. Use `read_file` to read it");
      if ([basename(place.folder), ...place.path.split("/")].some((name) => isNidoName(name)))
        throw new PlaceError("`list_directory` skips `.nido`. Choose a folder outside `.nido`");
      const listed = (await listedIn(place)).filter(({ name }) => !isNidoName(name));
      const shown = listed.slice(0, maxEntries);
      const entries = await Promise.all(shown.map((item) => entryFor(place, item)));
      const totalEntries = listed.length;
      return { answer: { path, entries, totalEntries, truncated: totalEntries > shown.length } };
    } catch (error) {
      throw toolError(`list \`${path}\``, error);
    }
  },
});
