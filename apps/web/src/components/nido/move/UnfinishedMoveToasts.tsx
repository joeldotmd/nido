import type { UnfinishedTransfers } from "@nido/core/move-review";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useMovesFollowed } from "@/api/followed-moves";
import { moveKeys } from "@/api/move-queries";
import {
  readMoveEnd,
  useFinishTransfer,
  useUnfinishedTransfers,
  type ListedTransfer,
} from "@/api/transfer-queries";
import { toast } from "@nido/ui";
import { InlineCodeText } from "../InlineCodeText";
import { useWorkspace } from "../workspace-context";
import { MoveProgress } from "./MoveProgress";
import {
  actionLabel,
  canceledTitle,
  doneTitle,
  pressError,
  recoveryError,
  recoveryOf,
  runningTitle,
  stoppedTitle,
  unreadableLine,
  type Recovery,
} from "./transfer-sentences";

/**
 * What a transfer's toast shows. `stopped` waits for its button, with why the last try didn't work
 * (`error`). `running` shows the progress, titled by what `pressed` started, if anything.
 */
export type TransferToast =
  | { state: "stopped"; transfer: ListedTransfer; error: string | null }
  | { state: "running"; transfer: ListedTransfer; pressed: Recovery | null }
  | { state: "done" | "canceled"; transfer: ListedTransfer };

const plain = (sentence: string) => sentence.replaceAll("`", "");

/**
 * A transfer's toast, as `toast.add` takes it. A stopped or running one stays until it's acted on
 * or closed. Only a result goes after the usual time.
 */
export function transferToastOptions(view: TransferToast, onAct: () => void) {
  const { transfer } = view;
  switch (view.state) {
    case "stopped":
      return {
        title: <InlineCodeText message={stoppedTitle(transfer)} />,
        description: view.error === null ? undefined : <InlineCodeText message={view.error} />,
        actionProps: { children: actionLabel(transfer), onClick: onAct },
        timeout: 0,
      };
    case "running": {
      const title = runningTitle(transfer, view.pressed);
      return {
        title: <InlineCodeText message={title} />,
        description: (
          <MoveProgress
            // A clean-up keeps the stopped move's step and counts, which aren't its own: the bar
            // shows no amount.
            progress={view.pressed === "clean-up" ? null : (transfer.progress ?? null)}
            label={plain(title)}
          />
        ),
        actionProps: undefined,
        timeout: 0,
      };
    }
    case "done":
    case "canceled":
      return {
        title: (
          <InlineCodeText
            message={view.state === "done" ? doneTitle(transfer) : canceledTitle(transfer)}
          />
        ),
        description: undefined,
        actionProps: undefined,
        // The usual time, set again over a toast that stayed.
        timeout: undefined,
      };
  }
}

/** A record the API couldn't read, with no button. */
export const unreadableToastOptions = (record: UnfinishedTransfers["unreadable"][number]) => ({
  title: (
    <span className="wrap-anywhere">
      <InlineCodeText message={unreadableLine(record)} />
    </span>
  ),
  timeout: 0,
});

/**
 * The IDs of the moves this page already follows, such as a rename it runs or a move that’s part of
 * an undo or a group.
 */
function useFollowedMoves(nestId: string): ReadonlySet<string> {
  const cache = useQueryClient().getQueryCache();
  const followed = useSyncExternalStore(
    (onChange) =>
      cache.subscribe((event) => {
        if (event.type === "observerAdded" || event.type === "observerRemoved") onChange();
      }),
    () =>
      cache
        .findAll({ queryKey: ["nest", nestId, "move"] })
        .filter((query) => query.getObserversCount() > 0)
        .map((query) => String(query.queryKey[3]))
        .sort()
        .join("\n"),
  );
  const others = useMovesFollowed(nestId);
  return useMemo(
    () => new Set(`${followed}\n${others}`.split("\n").filter(Boolean)),
    [followed, others],
  );
}

/**
 * A press. `answeredAt` counts the list's reads when the API answered, and is null before: only a
 * later read of the list can say how the press went.
 */
type Press = { recovery: Recovery; answeredAt: number | null };

/**
 * What a toast last showed, to tell how its transfer ended when it leaves the list. `pressed` says
 * it showed a press's progress.
 */
type Shown = { transfer: ListedTransfer; state: TransferToast["state"]; pressed: boolean };

const toastId = (id: string) => `transfer-${id}`;
const unreadableToastId = (id: string) => `transfer-unreadable-${id}`;

/**
 * One toast for each of the open Nest's unfinished moves and copies, and for each record that can't
 * be read. A move this page already shows, as a rename's toast does, gets none. A closed toast
 * comes back the next time the page loads or the Nest opens, while its transfer is still
 * unfinished.
 */
export function UnfinishedMoveToasts() {
  const { nest } = useWorkspace();
  return <NestTransferToasts key={nest.id} nestId={nest.id} />;
}

function NestTransferToasts({ nestId }: { nestId: string }) {
  const list = useUnfinishedTransfers(nestId);
  const finish = useFinishTransfer(nestId);
  const client = useQueryClient();
  const followed = useFollowedMoves(nestId);
  const [presses, setPresses] = useState<ReadonlyMap<string, Press>>(new Map());
  const [errors, setErrors] = useState<ReadonlyMap<string, string>>(new Map());
  // Toasts the person closed, and those this closes itself, which aren't.
  const dismissed = useRef(new Set<string>());
  const closing = useRef(new Set<string>());
  const shown = useRef(new Map<string, Shown | null>());
  // Moves this page followed. After its follower ends, one stays hidden while the list still says
  // it's running, as a read from before its end does. One that stopped gets its toast.
  const wasFollowed = useRef(new Set<string>());
  for (const id of followed) wasFollowed.current.add(id);
  // Toasts waiting for how their move ended, and whether the page has left the Nest since.
  const ending = useRef(new Set<string>());
  const left = useRef(false);

  const close = (id: string) => {
    closing.current.add(id);
    toast.close(id);
  };
  const onClose = (id: string) => () => {
    if (!closing.current.delete(id)) dismissed.current.add(id);
  };

  // Only a read of the list after the API has answered a press can say how it went. Until then the
  // list is from before the press.
  const reads = () => client.getQueryState(moveKeys.transfers(nestId))?.dataUpdateCount ?? 0;
  const press = (transfer: ListedTransfer) => {
    if (presses.get(transfer.id)?.answeredAt === null) return;
    const recovery = recoveryOf(transfer);
    const forget = <T,>(map: ReadonlyMap<string, T>) => {
      const next = new Map(map);
      next.delete(transfer.id);
      return next;
    };
    setErrors(forget);
    setPresses((current) => new Map(current).set(transfer.id, { recovery, answeredAt: null }));
    finish
      .mutateAsync(transfer.id)
      .then(
        () => {
          // Counted now: React may run the update after the next read.
          const answeredAt = reads();
          setPresses((current) => new Map(current).set(transfer.id, { recovery, answeredAt }));
        },
        (error: unknown) => {
          setPresses(forget);
          const sentence = pressError(error, transfer);
          if (sentence !== null) {
            setErrors((current) => new Map(current).set(transfer.id, sentence));
          }
        },
      )
      .then(() => client.invalidateQueries({ queryKey: moveKeys.transfers(nestId), exact: true }));
  };
  const pressRef = useRef(press);
  pressRef.current = press;

  useEffect(() => {
    const data = list.data;
    if (data === undefined) return;
    const readCount = reads();
    const next = new Map<string, Shown | null>();
    for (const transfer of data.transfers) {
      const id = toastId(transfer.id);
      if (followed.has(transfer.id) || dismissed.current.has(id)) continue;
      if (transfer.running && wasFollowed.current.has(transfer.id)) continue;
      const pressed = presses.get(transfer.id);
      const settled = pressed?.answeredAt != null && readCount > pressed.answeredAt;
      // A press shows the progress until a read after the API's answer; from then on the list
      // says whether it's running.
      const view: TransferToast =
        transfer.running || (pressed !== undefined && !settled)
          ? { state: "running", transfer, pressed: pressed?.recovery ?? null }
          : {
              state: "stopped",
              transfer,
              error:
                errors.get(transfer.id) ??
                (transfer.error ? recoveryError(transfer.error, transfer) : null),
            };
      next.set(id, {
        transfer,
        state: view.state,
        pressed: view.state === "running" && view.pressed !== null,
      });
      toast.add({
        id,
        ...transferToastOptions(view, () => pressRef.current(transfer)),
        onClose: onClose(id),
      });
    }
    for (const record of data.unreadable) {
      const id = unreadableToastId(record.id);
      if (dismissed.current.has(id)) continue;
      next.set(id, null);
      if (!shown.current.has(id)) {
        toast.add({ id, ...unreadableToastOptions(record), onClose: onClose(id) });
      }
    }
    for (const [id, before] of shown.current) {
      if (next.has(id) || dismissed.current.has(id)) continue;
      const stillListed = data.transfers.some((transfer) => toastId(transfer.id) === id);
      if (before === null || stillListed || before.state !== "running") {
        close(id);
        continue;
      }
      // It left the list while running. After a press the API took, the press says how it ended. If
      // it left before the API answered, or the API refused, it was finished elsewhere and there's
      // nothing to say. A move that was running from before has its end read, which works only when
      // this API ran it.
      const { transfer } = before;
      const pressed = presses.get(transfer.id);
      if (before.pressed) {
        if (pressed?.answeredAt == null) {
          close(id);
          continue;
        }
        toast.add({
          id,
          ...transferToastOptions(
            { state: pressed.recovery === "finish" ? "done" : "canceled", transfer },
            () => {},
          ),
        });
        continue;
      }
      ending.current.add(id);
      void readMoveEnd(nestId, transfer).then((end) => {
        ending.current.delete(id);
        if (left.current) return;
        if (end?.state === "complete") {
          toast.add({ id, ...transferToastOptions({ state: "done", transfer }, () => {}) });
        } else {
          close(id);
        }
      });
    }
    shown.current = next;
    // `isFetching` runs this after each read, even one with the same answer. `close` and `onClose`
    // only touch refs and the press is read through its ref, so they aren't listed.
  }, [list.data, list.isFetching, followed, presses, errors, nestId]);

  // Leaving the Nest takes its toasts with it, those waiting for their move's end too.
  useEffect(() => {
    // Mounted again, as StrictMode does in development: still in the Nest.
    left.current = false;
    return () => {
      left.current = true;
      for (const id of [...shown.current.keys(), ...ending.current]) close(id);
      // Mounted again, the list's toasts are all added again, the unreadable records' too.
      shown.current = new Map();
    };
  }, []);

  return null;
}
