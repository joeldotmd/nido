import type { CSSProperties } from "react";

/**
 * Set `--keyboard-height` and `--keyboard-top` so the dialog fits above the phone keyboard even
 * when the page scrolls.
 */
export function aboveKeyboard(height: number, top = 0): CSSProperties {
  const variables: Record<`--${string}`, string> = {
    "--keyboard-height": `${height}px`,
    "--keyboard-top": `${top}px`,
  };
  return variables;
}
