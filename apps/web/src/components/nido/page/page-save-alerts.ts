import type { ReactNode } from "react";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { useEffect } from "react";
import { toast } from "@nido/ui";
import type { SaveQueue, SaveQueues } from "../save-queue";
import type { PageStart } from "./page-save";
import {
  SAVE_ANYWAY,
  saveFailure,
  secondsUntil,
  TRYING_AGAIN,
  tryingAgainIn,
  unableToSave,
} from "./save-sentences";

type PageQueue = SaveQueue<ProseMirrorNode, PageStart>;

/** Each open Page's name, for its failed-save toast: what its title shows. */
export const pageSaveNames = new WeakMap<PageQueue, string>();

/**
 * The Pages "Save anyway" was pressed for: their saves go through a read-only file until the Page
 * is left. Coming back and typing asks again.
 */
export const savingAnyway = new WeakSet<PageQueue>();

/** The Pages Ctrl/⌘+S was pressed for: their next save tries refused blocks again too. */
export const retryingHeld = new WeakSet<PageQueue>();

/**
 * Ctrl/⌘+S: saves at once, refused blocks included. With nothing waiting to save it sends nothing,
 * so a later save made by typing still leaves them out.
 */
export function saveNowWithHeld(queue: PageQueue): void {
  if (queue.getState().waiting) retryingHeld.add(queue);
  queue.saveNow();
}

let leaving = false;

/**
 * Whether the browser's page is hidden or being left: saves sent then must outlive it
 * (`keepalive`). False again once it shows.
 */
export const leavingPage = () => leaving;

/** How often the countdown is checked; it changes once a second. */
const TICK_MS = 250;

let nextToast = 0;

/** An error toast that stays until it's closed, with "Save anyway" when `onSaveAnyway` is given. */
export function failedSaveToast({
  id,
  title,
  line,
  onSaveAnyway,
  onClose,
}: {
  id: string;
  title: string;
  line: ReactNode;
  onSaveAnyway?: () => void;
  onClose?: () => void;
}) {
  return {
    id,
    title,
    description: line,
    type: "error",
    timeout: 0,
    actionProps: onSaveAnyway ? { children: SAVE_ANYWAY, onClick: onSaveAnyway } : undefined,
    onClose,
  };
}

/**
 * Shows one toast per Page whose save failed, in step with its queue. One closed by hand stays
 * closed until the failure changes or a save goes through. Meanwhile a timed retry goes at once
 * when the connection comes back, unsaved Pages save when the browser's page is hidden, as when a
 * phone puts the browser away, and leaving the site asks first while anything is unsaved. Returns
 * how to stop.
 */
export function watchPageSaves(queues: SaveQueues<ProseMirrorNode, PageStart>): () => void {
  const watched = new Map<PageQueue, () => void>();
  /** Each shown toast: its line and title, what failure it shows, and whether it was closed. */
  const shown = new Map<
    PageQueue,
    { id: string; kind: string; line: string; title: string; closed: boolean }
  >();
  const ids = new WeakMap<PageQueue, string>();
  const idOf = (queue: PageQueue) => {
    let id = ids.get(queue);
    if (id === undefined) {
      id = `page-save-${nextToast++}`;
      ids.set(queue, id);
    }
    return id;
  };

  const render = (queue: PageQueue) => {
    const state = queue.getState();
    const last = shown.get(queue);
    const failure = saveFailure(state.error);
    // A Page whose file is gone says so on its red bar, not in a toast.
    if (state.status !== "not-saved" || failure.kind === "missing") {
      if (last) {
        if (!last.closed) toast.close(last.id);
        shown.delete(queue);
      }
      return;
    }
    const line =
      failure.kind !== "retrying"
        ? failure.line
        : state.sending || state.retryAt === null
          ? TRYING_AGAIN
          : tryingAgainIn(secondsUntil(state.retryAt, Date.now()));
    // What the toast is about, without its countdown: a closed toast comes back when it changes.
    const kind = failure.kind === "retrying" ? "retrying" : `${failure.kind}: ${failure.line}`;
    const title = unableToSave(pageSaveNames.get(queue) ?? "");
    if (last?.closed && last.kind === kind) return;
    if (last && !last.closed && last.line === line && last.title === title) return;
    const id = last?.id ?? idOf(queue);
    const options = failedSaveToast({
      id,
      title,
      line,
      onSaveAnyway:
        failure.kind === "until-change" && failure.saveAnyway
          ? () => {
              savingAnyway.add(queue);
              queue.saveNow();
            }
          : undefined,
      onClose: () => {
        const now = shown.get(queue);
        if (now) shown.set(queue, { ...now, closed: true });
      },
    });
    if (last && !last.closed) toast.update(id, options);
    else toast.add(options);
    shown.set(queue, { id, kind, line, title, closed: false });
  };

  const watch = () => {
    for (const queue of queues.all()) {
      if (watched.has(queue)) continue;
      watched.set(
        queue,
        queue.subscribe(() => render(queue)),
      );
      render(queue);
    }
  };
  const stopWatching = queues.subscribe(watch);
  watch();

  // The countdown, while any toast counts down.
  const tick = setInterval(() => {
    for (const queue of shown.keys()) render(queue);
  }, TICK_MS);

  const online = () => {
    for (const queue of queues.all()) {
      const state = queue.getState();
      const { kind } = saveFailure(state.error);
      if (state.status === "not-saved" && kind !== "until-change" && kind !== "missing") {
        queue.saveNow();
      }
    }
  };
  // Leaving: what waits is saved at once, in requests that outlive the page.
  const saveAll = () => {
    leaving = true;
    for (const queue of queues.all()) if (queue.getState().waiting) queue.saveNow();
  };
  const hidden = () => {
    if (document.visibilityState === "hidden") saveAll();
    else leaving = false;
  };
  const back = () => {
    leaving = false;
  };
  const beforeUnload = (event: BeforeUnloadEvent) => {
    // Each save reaches its request before anything waits, so it goes with keepalive. Then the
    // flag goes back: "Leave site?" can be canceled, and `pagehide` sets it if the page is left.
    const was = leaving;
    saveAll();
    leaving = was;
    if (queues.all().some((queue) => queue.getState().waiting)) {
      event.preventDefault();
      // Older browsers show the prompt only with a return value.
      event.returnValue = "";
    }
  };
  window.addEventListener("online", online);
  document.addEventListener("visibilitychange", hidden);
  window.addEventListener("pagehide", saveAll);
  window.addEventListener("pageshow", back);
  window.addEventListener("beforeunload", beforeUnload);

  return () => {
    stopWatching();
    for (const stop of watched.values()) stop();
    clearInterval(tick);
    window.removeEventListener("online", online);
    document.removeEventListener("visibilitychange", hidden);
    window.removeEventListener("pagehide", saveAll);
    window.removeEventListener("pageshow", back);
    leaving = false;
    window.removeEventListener("beforeunload", beforeUnload);
  };
}

/** Watches every open Page's saves while the workspace is open (see `watchPageSaves`). */
export function usePageSaveAlerts(queues: SaveQueues<ProseMirrorNode, PageStart>): void {
  useEffect(() => watchPageSaves(queues), [queues]);
}
