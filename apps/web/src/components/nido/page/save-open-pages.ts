import { pageSaveQueues } from "./use-page-saving";

/** Wait at most 5s for each open page to save. */
const SAVE_WAIT_MS = 5000;

/**
 * A move or rename can update links in any open page. Ask all pages with unsaved edits to save in
 * parallel and wait for each attempt to finish, fail, or time out. Return whether any page had
 * unsaved edits when we started.
 */
export async function saveOpenPages(): Promise<boolean> {
  const unsaved = pageSaveQueues.all().filter((queue) => queue.getState().waiting);
  await Promise.all(
    unsaved.map(
      (queue) =>
        new Promise<void>((resolve) => {
          let sending = false;
          const look = () => {
            const state = queue.getState();
            // Stop after one save attempt so continued typing can’t hold up the move.
            if (state.waiting && (state.sending || !sending)) {
              sending ||= state.sending;
              return;
            }
            stop();
            clearTimeout(timer);
            resolve();
          };
          const stop = queue.subscribe(look);
          const timer = setTimeout(() => {
            stop();
            resolve();
          }, SAVE_WAIT_MS);
          queue.saveNow();
          look();
        }),
    ),
  );
  return unsaved.length > 0;
}
