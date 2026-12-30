import { join, relative, sep } from "node:path";
import { realpath } from "node:fs/promises";
import {
  findItemById,
  isPathInside,
  loadRegisteredNests,
  previewImageAction,
  readAction,
  runAction,
} from "@nido/core";
import { z } from "zod";
import { MAX_FILE_BYTES } from "./file-read.js";
import { pageAt, PageWithChildrenSchema, pageWithChildrenAt } from "./page-details.js";
import { absolutePath, errorMessage, PlaceError, placeAt, type Place } from "./place.js";
import { rootsIn } from "./roots.js";
import { defineTool, type ToolContext } from "./tool.js";

const OutputSchema = z.object({
  id: z.string(),
  title: z.string(),
  text: z.string(),
  page: PageWithChildrenSchema.optional(),
});

type Found = { place: Place; rootPath: string };

/** `search` uses `<root>:<path>` as the ID for files and for pages without an ID. */
async function fileFor(id: string, context: ToolContext): Promise<Found | null> {
  // Root names can contain colons, so use the longest matching name.
  const [root] = (await rootsIn(context))
    .filter(({ name }) => id.startsWith(`${name}:`))
    .sort((a, b) => b.name.length - a.name.length);
  if (!root) return null;
  const rootPath = await realpath(root.path);
  const place = await placeAt(join(rootPath, id.slice(root.name.length + 1)));
  if (!isPathInside(rootPath, join(place.folder, place.path))) {
    throw new PlaceError("the path leads outside its root");
  }
  return { place, rootPath };
}

/** A page can move after `search` finds it. Check the ID of the page at the saved path. */
async function foundPageFor(id: string, { foundPages }: ToolContext): Promise<Found | null> {
  const path = foundPages.get(id);
  if (path === undefined) return null;
  try {
    const place = await placeAt(path);
    const page = await pageAt(place, place.path);
    return page?.id === id ? { place, rootPath: place.folder } : null;
  } catch {
    return null;
  }
}

async function pageFor(id: string, { findHome, idMaps }: ToolContext): Promise<Found | null> {
  const homePath = await findHome();
  if (homePath === null) return null;
  const item = await findItemById(homePath, id, { idMaps });
  if ("missing" in item) return null;
  const nests = await loadRegisteredNests(homePath);
  const nest = nests.find((candidate) => candidate.id === item.nestId);
  if (!nest) return null;
  const place = await placeAt(join(nest.rootPath, item.summary.path));
  return { place, rootPath: place.folder };
}

export const fetchTool = defineTool({
  name: "fetch",
  description:
    "Read one result from search by its ID. In a Nest, a page also has its kind and the pages inside it, and it keeps its ID when it is moved or renamed.",
  input: z.strictObject({ id: z.string() }),
  output: OutputSchema,
  run: async ({ id }, context) => {
    try {
      const found =
        (await foundPageFor(id, context)) ??
        (await fileFor(id, context)) ??
        (await pageFor(id, context));
      if (!found) throw new PlaceError("not found");
      const { place, rootPath } = found;
      const { folder, path } = place;
      const useReadFile = `Use \`read_file\` with \`${absolutePath(place, path)}\``;
      if (!place.isFolder) {
        const image = await runAction(previewImageAction, { path, maxBytes: 1 }, { folder });
        if (image.kind !== "not-image") throw new PlaceError(`it's an image. ${useReadFile}`);
      }
      const read = await runAction(readAction, { path, maxBytes: MAX_FILE_BYTES }, { folder });
      if (read.kind !== "text") {
        throw new PlaceError("the file contains a NUL byte or invalid UTF-8");
      }
      if (read.nextStartLine !== null || read.cutLines.length > 0) {
        throw new PlaceError(`the file is larger than 256 KB. ${useReadFile}`);
      }
      const page = await pageWithChildrenAt(place, read.path);
      const inRoot = relative(rootPath, join(folder, read.path)).split(sep).join("/");
      const answer: z.output<typeof OutputSchema> = {
        id,
        title: page?.title ?? inRoot,
        text: read.text,
      };
      if (page) answer.page = page;
      return { answer };
    } catch (error) {
      throw new Error(errorMessage(`fetch \`${id}\``, error));
    }
  },
});
