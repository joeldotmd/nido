// C0 and C1 control characters and DEL, which includes line breaks, tabs and the escape that
// starts a terminal color code.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]+/g;

/** `text` with each run of control characters replaced by one space, so it shows on one line. */
export function replaceControlCharacters(text: string): string {
  return text.replace(CONTROL, " ");
}
