import type { ItemSummary } from "@nido/core/content-contract";
import type { QueryClient } from "@tanstack/react-query";
import { toast } from "@nido/ui";
import { apiSend } from "@/api/api-client";
import { whenReachable } from "@/api/api-connection";
import { isTrashed } from "@/api/api-guards";
import { folderQuery, nestPath } from "@/api/content-queries";
import type { MoveIfTaken } from "@/api/move-queries";
import { readAgain } from "@/api/read-again";
import { seenField, seenPath, withFreshPaths, type SeenPath } from "@/api/readings";
import { moveToEnd } from "@/api/run-move";
import { unreachable } from "@/api/undo-queries";
import { refreshAfterMove } from "@/api/title-queries";
import { MessageLines } from "../MessageLines";
import { inLine } from "../move/change-line";
import { nameTaken, runEnds } from "../move/move-runs";
import { moved, previewError, requestError } from "../move/move-sentences";
import { noteMove } from "../move/moves-here";
import { saveOpenPages } from "../page/save-open-pages";
import { trashError } from "../trash/trash-sentences";
import { trashedChange } from "../trash/use-restore";
import { joinChanges, severalToastId } from "../undo/join-changes";
import { followShownNest } from "../undo/shown-nest";
import { recordChange } from "../undo/undo-list";
import { showUndoable, type UndoableChange } from "../undo/undo-toast";
import { runningText, stoppedText, unknownText, type SeveralKind } from "./several-sentences";
import { askSeveral } from "./several-questions";

/** Show progress only if the action is still running after this many milliseconds. */
export const SLOW_SEVERAL_MS = 1000;

export type SeveralNest = { id: string; displayName: string };

/**
 * The result for one item. The page reports connection loss separately, so `reason` can be `null`.
 * Run `after` once the group is recorded so Undo handles any later change first.
 */
type ItemEnd =
  | { state: "done"; change: UndoableChange | null }
  | { state: "canceled" }
  | { state: "unknown" }
  | { state: "stopped"; reason: string | null; after?(): void };

type Progress = {
  /** Hide progress while the question is open. Restart the delay on resume. */
  pause(): void;
  resume(): void;
  stop(): void;
};

function showProgress(toastId: string, text: string, isShown: () => boolean): Progress {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => clearTimeout(timer);
  const resume = () => {
    timer = setTimeout(() => {
      if (!isShown()) return;
      toast.add({
        id: toastId,
        title: text,
        description: undefined,
        timeout: 0,
        actionProps: undefined,
      });
    }, SLOW_SEVERAL_MS);
  };
  resume();
  return {
    pause: () => {
      stop();
      toast.close(toastId);
    },
    resume,
    stop,
  };
}

/**
 * Queue the group as one change in this Nest. Run `act` in list order and stop on failure or
 * cancellation. Show one toast for the group. Record completed changes as one Undo step even if the
 * user switches Nests.
 */
function runInTurn(
  client: QueryClient,
  nest: SeveralNest,
  kind: SeveralKind,
  items: readonly ItemSummary[],
  act: (item: ItemSummary, rest: readonly ItemSummary[], progress: Progress) => Promise<ItemEnd>,
): Promise<void> {
  const toastId = severalToastId();
  const shown = followShownNest(() => toast.close(toastId));
  const progress = showProgress(toastId, runningText(kind, items.length), shown.isShown);
  return inLine(nest.id, async () => {
    const done: UndoableChange[] = [];
    let why: string | null = null;
    let after: (() => void) | undefined;
    for (const [index, item] of items.entries()) {
      const rest = items.slice(index + 1);
      const end = await act(item, rest, progress);
      if (end.state === "done") {
        // The last change is the first to undo.
        if (end.change) done.unshift(end.change);
        continue;
      }
      if (end.state === "stopped") {
        why = stoppedText(kind, item.name, rest.length, end.reason);
        after = end.after;
      } else if (end.state === "unknown") why = unknownText(kind, item.name, rest.length);
      break;
    }
    progress.stop();
    const change = done.length > 0 ? joinChanges(done, "Undo", toastId) : null;
    if (change) recordChange(change);
    if (shown.isShown()) {
      if (change?.toastId !== toastId) toast.close(toastId);
      if (change) showUndoable(client, change, "Undo", why ?? undefined);
      else if (why !== null) {
        toast.add({
          id: toastId,
          title: <MessageLines message={why} />,
          description: undefined,
          // Keep the error visible until dismissed when there’s no change to undo.
          timeout: 0,
          actionProps: undefined,
        });
      }
    }
    shown.stop();
    after?.();
    whenReachable(() => refreshAfterMove(client, nest.id));
  });
}

/** The names already in `folder`, hidden ones too. Empty if the folder can’t be read. */
async function namesIn(client: QueryClient, nestId: string, folder: string): Promise<Set<string>> {
  try {
    const query = folderQuery(nestId, folder, { showHidden: true });
    const { items } = await client.fetchQuery({ ...query, staleTime: 0 });
    return new Set(items.map((item) => item.name));
  } catch {
    return new Set();
  }
}

/**
 * Count remaining items whose names conflict with the folder’s contents or an earlier item in this
 * group.
 */
function countTaken(rest: readonly ItemSummary[], names: Set<string>): number {
  let count = 0;
  for (const { name } of rest) {
    if (names.has(name)) count += 1;
    names.add(name);
  }
  return count;
}

/**
 * Move items in order using their current names. If a name is taken, offer to reuse the choice for
 * later conflicts. Cancel skips this item and all remaining items.
 */
export function moveSeveral(
  client: QueryClient,
  nest: SeveralNest,
  items: readonly ItemSummary[],
  folder: SeenPath,
  returnFocus: HTMLElement | null,
): Promise<void> {
  // Reuse this choice for later name conflicts in the same move.
  let forAll: MoveIfTaken | undefined;
  return runInTurn(client, nest, "move", items, async (item, rest, progress) => {
    // Save edits first because the move can update links in any open page.
    await saveOpenPages();
    const notes: (() => void)[] = [];
    const move = (ifTaken: MoveIfTaken | undefined) =>
      moveToEnd(
        nest.id,
        { from: seenPath(item), to: { folder, name: item.name }, ifTaken },
        (to) => {
          notes.push(noteMove(nest.id, { from: item.path, to }));
        },
      );
    let end = await move(forAll);
    if (
      end.state === "answered" &&
      end.answer.state === "blocked" &&
      !forAll &&
      nameTaken(end.answer)
    ) {
      progress.pause();
      const others = countTaken(rest, await namesIn(client, nest.id, folder.path));
      const answer = await askSeveral(nest.id, { item, to: end.answer.to, others, returnFocus });
      if (answer === null) return { state: "canceled" };
      if (answer.forOthers) forAll = answer.choice;
      progress.resume();
      end = await move(answer.choice);
    }
    if (end.state === "error") {
      for (const forget of notes) forget();
      return { state: "stopped", reason: requestError(end.error, "move")?.message ?? null };
    }
    // Keep tracking the destination so an open page can follow the item if the move succeeded.
    if (end.state === "unknown") return end;
    const { answer } = end;
    const replaced = "replaced" in answer ? answer.replaced : undefined;
    if (answer.state !== "complete") {
      for (const forget of notes) forget();
      return {
        state: "stopped",
        reason: previewError(answer, "move", nest.displayName)?.message ?? null,
        // The move stopped after Replace, so offer to restore the item it left in the trash.
        after: () => {
          if (replaced) runEnds(nest.id)?.onReplaced(replaced, true);
        },
      };
    }
    const { id, from, to } = answer;
    if (from === to) return { state: "done", change: null };
    return {
      state: "done",
      change: {
        nestId: nest.id,
        changeId: id,
        toastId: `moved-${item.id ?? item.path}`,
        text: moved(from, to),
        undoneText: moved(to, from),
        original: { kind: "move", from, to, nestName: nest.displayName },
        replaced: replaced !== undefined,
      },
    };
  });
}

/** Move `items` to trash one after another. */
export function trashSeveral(
  client: QueryClient,
  nest: SeveralNest,
  items: readonly ItemSummary[],
): Promise<void> {
  return runInTurn(client, nest, "trash", items, async (item) => {
    try {
      const { entry } = await withFreshPaths(nest.id, [seenPath(item)], readAgain, ([at]) =>
        apiSend(
          "POST",
          nestPath(nest.id, "/trash"),
          { path: at!.path, ...seenField(at!) },
          isTrashed,
        ),
      );
      return { state: "done", change: trashedChange(nest.id, nest.displayName, entry) };
    } catch (error) {
      if (unreachable(error)) return { state: "unknown" };
      const reason = trashError(error, item.path, { nestName: nest.displayName });
      return { state: "stopped", reason };
    }
  });
}
