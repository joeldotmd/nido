/** Nest and path of the new page awaiting title selection. */
let waiting: { nestId: string; path: string } | null = null;

/** Select the title the next time this page appears. */
export function selectTitleWhenShown(nestId: string, path: string): void {
  waiting = { nestId, path };
}

/** If the page moves before it opens, use its new path to select the title. */
export function followTitleWhenShown(nestId: string, from: string, to: string): void {
  if (waiting?.nestId === nestId && waiting.path === from) waiting = { nestId, path: to };
}

/** Cancel the selection if the page fails to open. */
export function forgetTitleWhenShown(): void {
  waiting = null;
}

/**
 * Return true only on the first matching open so reopening the page leaves the title unselected.
 */
export function takeTitleWhenShown(nestId: string, path: string): boolean {
  if (waiting?.nestId !== nestId || waiting.path !== path) return false;
  waiting = null;
  return true;
}
