/** Moves blocks out of a page into a folder, where they become new pages. */

import { join, posix } from "node:path";
import { nodeFileSystem } from "../../filesystem/filesystem.js";
import { parseFrontmatter } from "../../utils/frontmatter.js";
import { createId } from "../../utils/id.js";
import type {
  MoveBlocksAnswer,
  NewPagesChoice,
  PageBlock,
  WrittenPage,
} from "../content-contract.js";
import { createItem } from "../create-item.js";
import { recordCreatedPaths, removeCreatedPaths } from "../created-paths.js";
import { readCollection } from "../fields/collection.js";
import { isWithin } from "../page-edit/start-document.js";
import { textRevision } from "../page-edit/text-revision.js";
import { savePageField } from "../page-field-save.js";
import { readNidoPageMetadata } from "../page-metadata.js";
import type { PageNaming } from "../page-names.js";
import { fitLinks, placesIn } from "./fit-links.js";
import type { MovedPlaces, NewPlace } from "./links-to-moved.js";
import {
  depart,
  leave,
  readPage,
  type Departure,
  type Leaving,
  type MoveBlocksOptions,
} from "./move-blocks.js";
import { newPagesFrom } from "./new-pages.js";

export type MoveBlocksToFolderRequest = Leaving & {
  /** The folder the new pages go in. */
  folder: string;
  newPages: NewPagesChoice;
};

export type MoveBlocksToFolderOptions = MoveBlocksOptions & {
  /** Settings for naming the new pages' folders. */
  naming?: PageNaming;
};

/**
 * Find the first Done choice in the Collection's first status field. Return null if either is
 * missing.
 */
async function doneStatus(nestRoot: string, folder: string) {
  const text = await nodeFileSystem
    .readText(join(nestRoot, ...folder.split("/"), "page.md"))
    .catch(() => null);
  if (text === null) return null;
  let collection: ReturnType<typeof readCollection>;
  try {
    collection = readCollection(parseFrontmatter(text));
  } catch {
    // Without readable frontmatter, we can't identify a status field.
    return null;
  }
  const field = collection?.fields.find(({ type }) => type === "status");
  const choice = field?.choices.find(({ group }) => group === "done");
  return field && choice ? { name: field.name, value: choice.name } : null;
}

/**
 * Create all destination pages before removing any source blocks. If creation fails, remove the
 * pages created by this request and rethrow the error.
 */
export async function moveBlocksToFolder(
  nestRoot: string,
  request: MoveBlocksToFolderRequest,
  options: MoveBlocksToFolderOptions,
): Promise<MoveBlocksAnswer> {
  const { naming } = options;
  const source = await readPage(nestRoot, request.path);
  const departure = await depart(nestRoot, source, request, options);
  if ("answer" in departure) return departure.answer;
  const { document, selected, links } = departure;
  const pages = newPagesFrom(selected, document, request.newPages, links.parser, naming);
  const status = pages.some(({ done }) => done) ? await doneStatus(nestRoot, request.folder) : null;

  const recorded = recordCreatedPaths(nodeFileSystem);
  const made: { page: NewPlace["page"]; text: string }[] = [];
  try {
    for (const [index, { title, content, done }] of pages.entries()) {
      // Use a temporary folder name to calculate relative links at the correct depth before the
      // page has a name.
      const file = posix.join(request.folder, createId(), "page.md");
      const names = namesIn(departure, blocksOfPage(departure, index, pages.length), content.text);
      const fitted = await fitLinks(content, source, file, links, new Map(present(names)));
      const body = [fitted.text, ...fitted.definitions.map(({ text }) => text)]
        .filter((text) => text !== "")
        .join("\n\n");
      const { path } = await createItem(
        nestRoot,
        { kind: "page", folder: request.folder, name: title ?? undefined },
        { fs: recorded.fs, naming, body },
      );
      const created = await readPage(nestRoot, path);
      if (done && status) {
        await savePageField(nestRoot, path, {
          revision: textRevision(created.text, created.bom),
          ...status,
        });
      }
      const id = readNidoPageMetadata(created.text)?.id ?? null;
      made.push({ page: { path, file: created.file, id }, text: created.text });
    }
  } catch (error) {
    await removeCreatedPaths(nodeFileSystem, recorded.created);
    throw error;
  }

  const places = placesInPages(departure, made);
  const carried = new Set(
    pages.flatMap(({ content }) => content.definitions.map(({ label }) => label)),
  );
  const created = made.map(({ page }) => page.path);
  const written = await writtenPages(nestRoot, made);
  const answer = await leave(departure, carried, places, written, { created });
  // Read the final revisions again because updating links between new pages may have changed their
  // files.
  return answer.status === "moved"
    ? { ...answer, targets: await writtenPages(nestRoot, made) }
    : answer;
}

const writtenPages = (nestRoot: string, made: { page: NewPlace["page"] }[]) =>
  Promise.all(
    made.map(async ({ page: { path } }): Promise<WrittenPage> => {
      const { text, bom } = await readPage(nestRoot, path);
      return { path, revision: textRevision(text, bom) };
    }),
  );

/** The blocks in the new page at `index`, of `count` pages. */
const blocksOfPage = ({ selected: { blocks } }: Departure, index: number, count: number) =>
  count === 1 ? blocks : blocks.slice(index, index + 1);

/**
 * The name `text` gives each heading and block ID in `blocks`. Null means the block became the page
 * title.
 */
function namesIn(
  { document, links }: Departure,
  blocks: PageBlock[],
  text: string,
): [string, string | null][] {
  const there = placesIn(text, links.parser);
  const moving = [...document.byKey.values()].filter(({ key }) =>
    blocks.some((block) => isWithin(key, block.key)),
  );
  const headings = moving.flatMap(({ data }) => (data.type === "heading" ? [data.anchor] : []));
  // Align headings from the end because only the first heading can become the page title.
  const titled = headings.length - there.anchors.length;
  return [
    ...headings.map((anchor, at): [string, string | null] => [
      anchor,
      there.anchors[at - titled] ?? null,
    ]),
    ...moving.flatMap(({ id }): [string, string | null][] =>
      id === null ? [] : [[id, there.ids.includes(id) ? id : null]],
    ),
  ];
}

const present = (names: [string, string | null][]) =>
  names.flatMap(([place, name]): [string, string][] => (name === null ? [] : [[place, name]]));

/** Map each moved heading and block ID to its new page. */
function placesInPages(
  departure: Departure,
  made: { page: NewPlace["page"]; text: string }[],
): MovedPlaces["places"] {
  return new Map(
    made.flatMap(({ page, text }, index) =>
      namesIn(departure, blocksOfPage(departure, index, made.length), text).map(
        ([place, name]): [string, NewPlace] => [place, { page, name }],
      ),
    ),
  );
}
