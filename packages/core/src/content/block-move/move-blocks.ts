/** Moves blocks out of a page, to the end of another one. */

import { join } from "node:path";
import { nodeFileSystem } from "../../filesystem/filesystem.js";
import { leadingBom } from "../../filesystem/replace-file.js";
import type { ChangeSender } from "../change-sender.js";
import type { BlockRun, MoveBlocksAnswer, PageBlock, WrittenPage } from "../content-contract.js";
import { buildIdMap, type IdMap } from "../id-map.js";
import { resolveLink } from "../link-resolution.js";
import { canWrite, remembering } from "../move-links.js";
import { resolveSafeContentMutationTarget } from "../mutation-safety.js";
import { pageFilePath } from "../page-document.js";
import {
  rewritePageFile,
  type PageFileSaveOptions,
  type PageRewrite,
} from "../page-edit/page-file-save.js";
import { isWithin, readDocument, type StartDocument } from "../page-edit/start-document.js";
import { readNidoPageMetadata } from "../page-metadata.js";
import { textRevision } from "../page-edit/text-revision.js";
import { savePageText, type PageSaveFile } from "../page-merge/page-save.js";
import { ContentReadError, decodeText } from "../read.js";
import { snapshotDigestAt } from "../transfer-snapshot.js";
import type { TransferAuthority } from "../transfer-types.js";
import { addToEnd } from "./add-to-page.js";
import { writeBlockMoveRecord } from "./block-move-record.js";
import { writeBlockMoveTexts, type ChangedPage } from "./block-move-texts.js";
import { fitLinks, placesIn, type LeftPage } from "./fit-links.js";
import { leavingEdits } from "./leave-page.js";
import { selectRun, type SelectedRun } from "./selected-run.js";
import {
  pointToMoved,
  type LinkOptions,
  type MovedPlaces,
  type NewPlace,
} from "./links-to-moved.js";
import { itemPathOf, pointOtherPages } from "./other-pages.js";
import { removesOnly } from "./removal-check.js";
import { takeRun } from "./taken-run.js";

/** Source page and the revision used to select the blocks. */
export type Leaving = { path: string; revision: string; blocks: BlockRun };

export type MoveBlocksRequest = Leaving & {
  /** The page they go to. */
  target: string;
};

export type MoveBlocksOptions = PageFileSaveOptions & {
  nestId: string;
  /** Authority to record for this move. */
  authority: TransferAuthority;
  sender?: ChangeSender;
  /** The Nest's IDs, when the caller has them. */
  idMap?: IdMap;
};

export type ReadPage = LeftPage & { text: string; bom: boolean; absolutePath: string };

export async function readPage(nestRoot: string, path: string): Promise<ReadPage> {
  const file = await pageFilePath(nestRoot, path);
  const { absolutePath } = await resolveSafeContentMutationTarget(nodeFileSystem, nestRoot, file);
  const bytes = await nodeFileSystem.readBytes(absolutePath);
  const text = decodeText(bytes);
  if (text === null) {
    throw new ContentReadError(`Page is not UTF-8 text: "${path}"`, "it isn't valid UTF-8 text");
  }
  return { path: itemPathOf(file), file, text, bom: leadingBom(bytes) !== "", absolutePath };
}

/** Validated selection and the information needed to remove it from the source. */
export type Departure = {
  nestRoot: string;
  selected: SelectedRun;
  source: ReadPage;
  revision: string;
  document: StartDocument;
  /** Each heading's anchor in the blocks: a second heading "Plan" is `plan-1`. */
  anchors: string[];
  ids: string[];
  idMap: IdMap;
  options: MoveBlocksOptions;
  links: LinkOptions;
};

/** Read the selected blocks or return the reason the move can't start. */
export async function depart(
  nestRoot: string,
  source: ReadPage,
  { revision, blocks: run }: Leaving,
  options: MoveBlocksOptions,
): Promise<Departure | { answer: MoveBlocksAnswer }> {
  if (textRevision(source.text, source.bom) !== revision)
    return { answer: { status: "source-changed" } };
  const { parser, nestId } = options;
  const document = readDocument(source.text, parser);
  const selected = selectRun(document, run);
  if (selected === null) return { answer: { status: "no-such-blocks" } };
  // Try removing the selection in memory before writing the destination.
  const all = new Set(selected.unused.map(({ label }) => label));
  const edits = leavingEdits(document, selected, all);
  if (edits.length === 0) return { answer: { status: "cant-remove" } };
  const trial = savePageText(source, { revision, edits }, options);
  if (
    trial.status !== "saved" ||
    !removesOnly(source.text, trial.text, { document, blocks: selected.blocks }, parser)
  )
    return { answer: { status: "cant-remove" } };
  // Check that the source is writable before copying anything to the destination.
  if (!(await canWrite(nodeFileSystem, source.absolutePath)))
    return { answer: { status: "read-only", page: "source" } };

  const moving = [...document.byKey.values()].filter(({ key }) =>
    selected.blocks.some((block) => isWithin(key, block.key)),
  );
  const idMap = options.idMap ?? (await buildIdMap(nestRoot));
  const fs = remembering(nodeFileSystem);
  return {
    nestRoot,
    selected,
    source,
    revision,
    document,
    anchors: moving.flatMap(({ data }) => (data.type === "heading" ? [data.anchor] : [])),
    ids: moving.flatMap(({ id }) => (id === null ? [] : [id])),
    idMap,
    options,
    links: {
      parser,
      resolve: (file, link) => resolveLink(nestRoot, file, link, { nestId, idMap, fs }),
    },
  };
}

/**
 * Find headings whose anchors change when an earlier heading moves away.
 * For example, moving the first “Plan” changes the next anchor from `plan-1` to `plan`.
 * Return no matches if the headings have changed since the page was read.
 */
function renamedHeadings(
  { document, selected, source, idMap, links: { parser } }: Departure,
  before: string,
  after: string,
): MovedPlaces["places"] {
  const headings = [...document.byKey.values()].filter(({ data }) => data.type === "heading");
  const anchorOf = ({ data }: PageBlock) => (data.type === "heading" ? data.anchor : "");
  const staying = headings
    .filter(({ key }) => !selected.blocks.some((block) => isWithin(key, block.key)))
    .map(anchorOf);
  const now = placesIn(after, parser).anchors;
  const wasRead = placesIn(before, parser).anchors.join("\n") === headings.map(anchorOf).join("\n");
  if (!wasRead || now.length !== staying.length) return new Map();
  const id = [...idMap].find(([, path]) => path === source.path)?.[0] ?? null;
  const page = { path: source.path, file: source.file, id };
  return new Map(
    staying.flatMap((anchor, index): [string, NewPlace][] =>
      anchor === now[index] ? [] : [[anchor, { page, name: now[index]! }]],
    ),
  );
}

/**
 * Once the destinations are saved, remove the source blocks and update links. Return `in-both` if
 * removal fails. Report skipped link updates separately.
 */
export async function leave(
  departure: Departure,
  carried: ReadonlySet<string>,
  places: MovedPlaces["places"],
  targets: WrittenPage[],
  /** The target page's change, or the paths of the new pages. */
  added: { page: ChangedPage } | { created: string[] },
): Promise<MoveBlocksAnswer> {
  const { nestRoot, selected, source, revision, document, options, links } = departure;
  type Left = { page: ChangedPage; moved: MovedPlaces };
  const rewrite = async (file: PageSaveFile): Promise<PageRewrite<Left, null>> => {
    // Keep the definitions if the source changed. New text may refer to them.
    const edits = leavingEdits(
      document,
      selected,
      file.text === source.text ? carried : new Set<string>(),
    );
    const saved = savePageText(
      file,
      { revision, startText: source.text, startBom: source.bom, edits },
      options,
    );
    if (saved.status !== "saved" || saved.report.keptAgainstDelete.length > 0)
      return { answer: null };
    const leaving = { document, blocks: selected.blocks };
    if (!removesOnly(file.text, saved.text, leaving, options.parser)) return { answer: null };
    const staying = renamedHeadings(departure, file.text, saved.text);
    const moved = { from: source, places: new Map([...staying, ...places]) };
    const pointed = await pointToMoved(saved.text, source.file, moved, links);
    const after = pointed?.text ?? saved.text;
    return {
      write: after,
      saved: { page: { path: source.path, role: "source", before: file.text, after }, moved },
    };
  };
  // The destination is already saved. Report a failed removal so the caller knows where to find the
  // blocks.
  const left = await rewritePageFile<Left, null>(
    nestRoot,
    source.path,
    false,
    options,
    rewrite,
  ).catch(() => null);
  if (left === null) return { status: "in-both", reason: "failed", targets };
  if ("answer" in left) return { status: "in-both", reason: "changed", targets };
  if ("status" in left) return { status: "in-both", reason: left.status, targets };
  const { changed, ...counts } = await pointOtherPages(nestRoot, left.saved.moved, {
    ...options,
    ...links,
  });
  const pages = "page" in added ? [added.page, left.saved.page] : [left.saved.page];
  const created = "created" in added ? added.created : [];
  return {
    status: "moved",
    changeId: await recorded(nestRoot, [...pages, ...changed], created, options),
    source: { path: source.path, revision: left.revision },
    targets,
    links: counts,
  };
}

/**
 * The move has already succeeded. If the undo record can't be saved, return null for the change ID.
 */
async function recorded(
  nestRoot: string,
  changes: ChangedPage[],
  created: string[],
  options: MoveBlocksOptions,
): Promise<string | null> {
  const pages = new Map<string, ChangedPage>();
  for (const change of changes) {
    // A new page goes to the trash whole. A page written twice changed once.
    if (created.includes(change.path)) continue;
    const first = pages.get(change.path);
    pages.set(change.path, first ? { ...first, after: change.after } : change);
  }
  try {
    const digests = await Promise.all(
      created.map(async (path) => ({
        path,
        digest: await snapshotDigestAt(nodeFileSystem, join(nestRoot, ...path.split("/"))),
      })),
    );
    const changed = [...pages.values()];
    const withIds = await Promise.all(
      created.map(async (path) => ({
        path,
        id: readNidoPageMetadata((await readPage(nestRoot, path)).text)?.id ?? null,
      })),
    );
    const id = await writeBlockMoveTexts(nestRoot, changed, new Date(), withIds);
    return (await writeBlockMoveRecord(nestRoot, id, changed, digests, options)).id;
  } catch {
    return null;
  }
}

/**
 * Append the blocks before removing them from the source so a failed save can't lose the selection.
 * If the destination changes, read it again and append at its new end. Update links within the
 * blocks and links to them.
 */
export async function moveBlocksToPage(
  nestRoot: string,
  request: MoveBlocksRequest,
  options: MoveBlocksOptions,
): Promise<MoveBlocksAnswer> {
  const { parser } = options;
  const source = await readPage(nestRoot, request.path);
  const target = await readPage(nestRoot, request.target);
  if (source.file === target.file) return { status: "same-page" };
  const departure = await depart(nestRoot, source, request, options);
  if ("answer" in departure) return departure.answer;
  const { document, anchors, ids, idMap, links } = departure;
  const taken = takeRun(document, departure.selected);
  // Named as in the page they leave: the target's names aren't known yet.
  const unchanged = new Map([...ids, ...anchors].map((place) => [place, place]));
  const fitted = await fitLinks(taken, source, target.file, links, unchanged);
  const id = [...idMap].find(([, path]) => path === target.path)?.[0] ?? null;
  const page = { path: target.path, file: target.file, id };

  type Added = { places: MovedPlaces["places"]; page: ChangedPage };
  const rewrite = async (file: PageSaveFile): Promise<PageRewrite<Added, null>> => {
    let text = addToEnd(file.text, fitted, parser);
    if (text === null) return { answer: null };
    // The last heading anchors in the destination belong to the appended blocks.
    const there = placesIn(text, parser).anchors;
    const names = new Map([
      ...ids.map((each): [string, string] => [each, each]),
      ...anchors.map((anchor, index): [string, string] => [
        anchor,
        there[there.length - anchors.length + index]!,
      ]),
    ]);
    if ([...names].some(([now, next]) => now !== next)) {
      const refitted = await fitLinks(taken, source, target.file, links, names);
      text = addToEnd(file.text, refitted, parser);
      if (text === null) return { answer: null };
    }
    const places = new Map([...names].map(([now, name]) => [now, { page, name }]));
    const pointed = await pointToMoved(text, target.file, { from: source, places }, links);
    const after = pointed?.text ?? text;
    return {
      write: after,
      saved: { places, page: { path: target.path, role: "target", before: file.text, after } },
    };
  };
  const added = await rewritePageFile<Added, null>(nestRoot, target.path, false, options, rewrite);
  if ("answer" in added) return { status: "cant-add" };
  if ("status" in added) return { status: added.status, page: "target" };
  const carried = new Set(taken.definitions.map(({ label }) => label));
  const { places, page: change } = added.saved;
  const written = { path: target.path, revision: added.revision };
  return leave(departure, carried, places, [written], { page: change });
}
