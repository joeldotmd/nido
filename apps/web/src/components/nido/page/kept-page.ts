import type { PageDocument, PageRestoreBody } from "@nido/core/content-contract";
import type { JSONContent } from "@tiptap/react";
import { createContext, useContext } from "react";
import { restorePage } from "@/api/content-queries";
import type { SaveQueue, SaveTarget } from "../save-queue";
import { pageDocumentToTiptap, type PageLinks } from "./page-document-to-tiptap";
import { unsavedEdits, type PageStart } from "./page-save";
import { pageSaveQueues } from "./use-page-saving";

/**
 * A Page whose file was deleted outside Nido while it was open stays on screen as the editor last
 * had it, read-only, with "Restore". Only a Page this window loaded: one it never read gets the
 * deleted-item page.
 */

/** Set around the page of a Page deleted while it was open. */
export const KeptPageContext = createContext(false);

/** Whether the page shows a Page deleted while it was open. */
export function useKeptPage(): boolean {
  return useContext(KeptPageContext);
}

/** Whether this window loaded the Page: it has a save queue, or `document` from its last read. */
export function wasLoaded(target: SaveTarget, document: PageDocument | undefined): boolean {
  return pageSaveQueues.get(target) !== null || document !== undefined;
}

/**
 * What the editor last had: its unsaved text, else the text it last saved or read, else `document`.
 * Null when this window never loaded the Page.
 */
export function keptContent(
  target: SaveTarget,
  document: PageDocument | undefined,
  links: PageLinks,
): JSONContent | null {
  const queue = pageSaveQueues.get(target);
  const doc = queue ? (queue.unsaved?.changes ?? queue.start.doc) : null;
  if (doc) return doc.toJSON();
  return document ? pageDocumentToTiptap(document, links) : null;
}

/** Resolves once `queue` has no save on its way. */
function sent(queue: Pick<SaveQueue<unknown, PageStart>, "getState" | "subscribe">): Promise<void> {
  return new Promise((resolve) => {
    if (!queue.getState().sending) return resolve();
    const stop = queue.subscribe(() => {
      if (queue.getState().sending) return;
      stop();
      resolve();
    });
  });
}

const unableToRestore = (path: string, reason: string) =>
  `Unable to restore \`${path}\`: ${reason}`;

/**
 * `restored`: the Page is at `path`, `beside` its old place when something else has that. From the
 * trash, its edits may still wait for the next save. `back`: it was back already, its unsaved text
 * left to the next save. `failed`: `message` says why.
 */
export type KeptRestore =
  | { status: "restored"; path: string; beside: boolean }
  | { status: "back" }
  | { status: "failed"; message: string };

/**
 * Puts the Page back with what the editor last had: from the trash when it's there, else rebuilt
 * from that text, and as "name (restored)" when its place is taken, without asking. What was
 * unsaved is forgotten only once it's written, so no save sends it again. `document` is the last
 * read, for a Page with no save queue. Throws when the API can't be reached or refuses the request.
 */
export async function restoreKeptPage(
  target: SaveTarget & { id: string; seen?: string | null },
  document: PageDocument | undefined,
): Promise<KeptRestore> {
  const queue = pageSaveQueues.get(target);
  let body: PageRestoreBody;
  if (queue) {
    // A save of it may still be on its way: what it held is unsaved again once it's answered.
    await sent(queue);
    const unsaved = queue.unsaved;
    const { from, edits } = unsaved
      ? unsavedEdits(unsaved.changes, unsaved.start, queue.start)
      : { from: queue.start, edits: [] };
    body = { path: from.path, id: from.id, startText: from.text, startBom: from.bom, edits };
  } else if (document) {
    body = {
      path: target.path,
      id: target.id,
      startText: document.text,
      startBom: document.bom,
      edits: [],
    };
  } else {
    throw new Error(`Nothing was loaded from ${target.path}.`);
  }

  // Send the reading only with its original path. A later save may have moved the page, and the API
  // needs the matching reading to find its parent folder.
  if (target.seen && body.path === target.path) body = { ...body, seen: target.seen };
  const answer = await restorePage(target.nestId, body);
  // Back from the trash, but without the edits. They stay queued: the Page's own saves send them,
  // and say so if they fail again.
  if ("restored" in answer && answer.restored) {
    return { status: "restored", ...answer.restored };
  }
  switch (answer.status) {
    case "restored":
      queue?.discard();
      return { status: "restored", path: answer.path, beside: answer.beside };
    case "saved":
      // It was back already, and the text is saved there.
      queue?.discard();
      return { status: "restored", path: answer.path, beside: false };
    case "names-taken":
      return {
        status: "failed",
        message: unableToRestore(body.path, "every “(restored)” name is taken."),
      };
    case "not-permitted":
      return {
        status: "failed",
        message: unableToRestore(body.path, "you don't have permission."),
      };
    case "refused":
      return {
        status: "failed",
        message: unableToRestore(body.path, "saving would have changed other parts of the file."),
      };
    default:
      // Back already, but its text isn't saved yet: its page saves it, and says so if that fails.
      return { status: "back" };
  }
}
