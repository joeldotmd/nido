// Source's box and Monaco's metrics, apart from `SourceViewer` so its placeholder can share them
// without loading Monaco.

/** Source's box: a fixed height, whatever the file's length. */
export const sourceBoxClass = "h-[min(68vh,760px)] min-h-96";

export const SOURCE_FONT_SIZE = 14;
export const SOURCE_LINE_HEIGHT = 21;
export const SOURCE_PADDING_TOP = 14;
export const SOURCE_PADDING_BOTTOM = 20;
/** The fewest digits the line numbers make room for. */
export const SOURCE_LINE_NUMBER_CHARS = 3;
