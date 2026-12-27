import { rowsThatFit } from "./placeholder-shapes";

// Keep these sizes separate so the placeholder can use them without loading the editor.
// In `index.css`, `.nido-source-viewer` gives line numbers less room on phones.

export const SOURCE_FONT_SIZE = 14;
export const SOURCE_LINE_HEIGHT = 21;
export const SOURCE_PADDING_TOP = 14;
export const SOURCE_PADDING_BOTTOM = 20;

/** How many lines fit in the window without scrolling. */
export const sourceLinesThatFit = () => rowsThatFit(SOURCE_LINE_HEIGHT);
