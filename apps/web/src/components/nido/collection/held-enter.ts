import type { KeyboardEvent } from "react";

/**
 * For a button that takes the focus as Enter saves something: holding that Enter doesn't press the
 * button too.
 */
export function ignoreHeldEnter(event: KeyboardEvent) {
  if (event.key === "Enter" && event.repeat) event.preventDefault();
}
