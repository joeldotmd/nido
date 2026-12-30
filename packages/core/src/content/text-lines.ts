/** Yields lines without their endings, using the same line boundaries as `readLines`. */
export function* textLines(text: string): Generator<string> {
  let from = 0;
  while (from < text.length) {
    const newline = text.indexOf("\n", from);
    const next = newline === -1 ? text.length : newline;
    const carriageReturn = newline > from && text[newline - 1] === "\r";
    yield text.slice(from, carriageReturn ? next - 1 : next);
    from = next + 1;
  }
}
