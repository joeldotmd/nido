// Changes one thing in a value written between brackets, such as `{type: number}` or
// `[{name: Open}, {name: Done}]`, on one line or over several, and leaves every other character as it
// was: the spelling of numbers, quotes, comments and spaces. The careful frontmatter writer
// (`frontmatter-edit.ts`) uses it, and reads the result back to check it.

import type { KeyChange, NidoPath } from "./frontmatter-edit.js";

/** How the writer spells a key and a value between brackets; null when YAML can't hold it. */
export interface FlowSpelling {
  key: (key: string) => string;
  value: (value: unknown) => string | null;
  /** The key that `text` reads as, or null. */
  readKey: (text: string) => string | null;
  isEmpty: (text: string) => boolean;
}

/** A value's place in the text, as `readFlow` finds it; one between brackets also has its entries. */
export type FlowValue = { from: number; to: number; entries?: FlowEntry[]; isMap?: boolean };

/** An item or a `key: value` pair. `next` is past its comma, or its end when it has none. */
type FlowEntry = {
  from: number;
  to: number;
  next: number;
  key: { from: number; to: number } | null;
  value: FlowValue;
};

/** What YAML reads as blank. Any other space, such as a no-break space, is part of a text. */
const BLANK = /[ \t\r\n]/u;
export const isBlank = (text: string) => /^[ \t\r\n]*$/u.test(text);

/** Past the spaces, line breaks and comments from `at`. */
function pastGap(text: string, at: number): number {
  let i = at;
  while (i < text.length) {
    if (BLANK.test(text[i]!)) i++;
    else if (text[i] === "#" && BLANK.test(text[i - 1] ?? " ")) {
      while (i < text.length && text[i] !== "\n") i++;
    } else break;
  }
  return i;
}

/** The end of the single value at `at`: quoted text, or plain up to what ends it. */
function singleEnd(text: string, at: number): number | null {
  const quoted = /"(?:[^"\\]|\\[^])*"|'(?:[^']|'')*'/uy;
  quoted.lastIndex = at;
  const quote = quoted.exec(text);
  if (quote) return at + quote[0].length;
  if (/["']/u.test(text[at] ?? "")) return null;
  let end = at;
  for (let i = at; i < text.length; i++) {
    const char = text[i]!;
    if (/[,[\]{}]/u.test(char)) break;
    if (char === ":" && /[ \t\r\n,[\]{}]/u.test(text[i + 1] ?? " ")) break;
    if (char === "#" && BLANK.test(text[i - 1] ?? " ")) break;
    if (!BLANK.test(char)) end = i + 1;
  }
  return end;
}

/** The value at `at`, or null when it isn't written in a way this reads. */
function valueAt(text: string, at: number): FlowValue | null {
  const open = text[at];
  if (open !== "[" && open !== "{") {
    const to = singleEnd(text, at);
    return to === null ? null : { from: at, to };
  }
  const isMap = open === "{";
  const entries: FlowEntry[] = [];
  let i = pastGap(text, at + 1);
  while (text[i] !== (isMap ? "}" : "]")) {
    const from = i;
    let value = valueAt(text, i);
    if (value === null || (value.to === from && text[from] !== ":")) return null;
    let key: FlowEntry["key"] = null;
    i = pastGap(text, value.to);
    if (text[i] === ":") {
      key = { from: value.from, to: value.to };
      const start = pastGap(text, i + 1);
      // A key with no value ends at its colon.
      const none = /[,\]}]/u.test(text[start] ?? "");
      value = none ? { from: i + 1, to: i + 1 } : valueAt(text, start);
      if (value === null) return null;
      i = pastGap(text, value.to);
    } else if (isMap) {
      key = { from: value.from, to: value.to };
      value = { from: value.to, to: value.to };
    }
    const comma = text[i] === ",";
    if (!comma && !/[\]}]/u.test(text[i] ?? "")) return null;
    entries.push({ from, to: value.to, next: comma ? i + 1 : value.to, key, value });
    if (comma) i = pastGap(text, i + 1);
  }
  return { from: at, to: i + 1, entries, isMap };
}

const replaceAt = (text: string, from: number, to: number, by: string) =>
  text.slice(0, from) + by + text.slice(to);

/** The start of the line `at` is on, and the end of it, past its line break. */
const lineStart = (text: string, at: number) => text.lastIndexOf("\n", at - 1) + 1;
function lineEnd(text: string, at: number) {
  const end = text.indexOf("\n", at);
  return end === -1 ? text.length : end + 1;
}

/** `added` as the last entry: on a line of its own when the closing bracket is on one. */
function withEntry(text: string, value: FlowValue, added: string, eol: string): string {
  const close = value.to - 1;
  const last = value.entries?.at(-1);
  const end = last?.next ?? value.from + 1;
  const hasComma = last !== undefined && last.next > last.to;
  const closeLine = lineStart(text, close);
  if (closeLine > end && isBlank(text.slice(closeLine, close))) {
    // The indent of the last entry's line, unless the opening bracket is on that line.
    const start = last ? lineStart(text, last.from) : 0;
    const indent =
      last && start > value.from
        ? /^[ \t]*/u.exec(text.slice(start, last.from))![0]
        : `${text.slice(closeLine, close)}  `;
    const line = `${indent}${added}${hasComma ? "," : ""}${eol}`;
    const next = replaceAt(text, closeLine, closeLine, line);
    return last && !hasComma ? replaceAt(next, last.to, last.to, ",") : next;
  }
  if (!last) return replaceAt(text, end, end, added);
  return replaceAt(text, end, end, hasComma ? ` ${added}` : `, ${added}`);
}

/** The text without the entry at `at`: with its line when it has one, else with a comma. */
function withoutEntry(text: string, entries: FlowEntry[], at: number): string {
  const entry = entries[at]!;
  const start = lineStart(text, entry.from);
  const end = lineEnd(text, entry.next);
  const ownLine =
    isBlank(text.slice(start, entry.from)) &&
    /^[ \t]*(?:#[^\n]*)?\r?\n?$/u.test(text.slice(entry.next, end));
  if (ownLine) return replaceAt(text, start, end, "");
  const next = entries[at + 1];
  if (next) {
    const between = text.slice(entry.next, next.from);
    return replaceAt(text, entry.from, isBlank(between) ? next.from : entry.next, "");
  }
  const previous = entries[at - 1];
  // Without a comment between them, the comma before the last entry goes with it.
  const from =
    previous && isBlank(text.slice(previous.next, entry.from)) ? previous.to : entry.from;
  return replaceAt(text, from, entry.next, "");
}

/** The value that starts at `at`, or null when it's written in a way this doesn't read. */
export function readFlow(text: string, at: number): FlowValue | null {
  const root = valueAt(text, pastGap(text, at));
  if (root && root.entries === undefined) {
    // A single value on its key's line ends with the line; only one between brackets goes on.
    const line = text.slice(root.from, lineEnd(text, root.from)).replace(/[ \t\r\n]+$/u, "");
    root.to = Math.min(root.to, root.from + line.length);
  }
  return root;
}

/**
 * `text` with `change` made at `path` in `value`, or null when it can't be: a value on the way is
 * written in a way this doesn't read, or YAML can't hold the new one.
 */
export function editFlow(
  text: string,
  value: FlowValue,
  path: NidoPath,
  change: KeyChange,
  eol: string,
  spelling: FlowSpelling,
): string | null {
  const [key, ...rest] = path;
  const { entries, isMap } = value;
  if (entries === undefined) {
    // No value yet: the list or group of keys is written whole.
    if (!spelling.isEmpty(text.slice(value.from, value.to))) return null;
    const made = newValue(path, change);
    const written = made && spelling.value(made.value);
    if (written === null) return null;
    const space = BLANK.test(text[value.from - 1] ?? "") ? "" : " ";
    return replaceAt(text, value.from, value.to, space + written);
  }

  if (key === undefined) {
    if (isMap) return null;
    if (change.kind === "append") {
      const added = spelling.value(change.value);
      return added === null ? null : withEntry(text, value, added, eol);
    }
    if (change.kind !== "order") return null;
    const ordered = change.order.map((each) => entries[each]);
    let next = "";
    let end = value.from;
    for (const [place, entry] of entries.entries()) {
      const moved = ordered[place];
      const gap = text.slice(end, entry.from);
      // A comment would stay behind, under another item.
      if (moved === undefined || gap.includes("#")) return null;
      next += gap + text.slice(moved.from, moved.to);
      end = entry.to;
    }
    const tail = text.slice(end, value.to);
    return tail.includes("#") ? null : replaceAt(text, value.from, value.to, next + tail);
  }

  if (typeof key === "number" ? isMap : !isMap) return null;
  const place =
    typeof key === "number"
      ? key
      : entries.findIndex(
          (each) => each.key && spelling.readKey(text.slice(each.key.from, each.key.to)) === key,
        );
  const entry = entries[place];
  if (!entry) {
    if (change.kind === "remove" || change.kind === "rename") return text;
    const made = typeof key === "string" ? newValue(rest, change) : null;
    const written = made && spelling.value(made.value);
    if (written === null) return null;
    return withEntry(text, value, `${spelling.key(String(key))}: ${written}`, eol);
  }
  // A pair in a list, `[a: b]`, isn't edited inside.
  if (typeof key === "number" && entry.key && !(rest.length === 0 && change.kind === "remove")) {
    return null;
  }
  if (rest.length > 0 || change.kind === "append" || change.kind === "order") {
    return editFlow(text, entry.value, rest, change, eol, spelling);
  }
  if (change.kind === "remove") return withoutEntry(text, entries, place);
  if (change.kind === "rename") {
    return entry.key && replaceAt(text, entry.key.from, entry.key.to, spelling.key(change.to));
  }
  const written = spelling.value(change.value);
  if (written === null) return null;
  const { from, to } = entry.value;
  // A key alone, `{a}`, gets its colon; one with nothing after its colon, a space.
  const lead = from < to ? "" : text[from - 1] === ":" ? " " : ": ";
  return replaceAt(text, from, to, lead + written);
}

/** The value that `change` makes where there is none, down `path`, or null when it makes none. */
function newValue(path: NidoPath, change: KeyChange): { value: unknown } | null {
  if (change.kind !== "set" && change.kind !== "append") return null;
  let value: unknown = change.kind === "append" ? [change.value] : change.value;
  for (const key of [...path].reverse()) {
    if (typeof key === "number") return null;
    value = Object.fromEntries([[key, value]]);
  }
  return { value };
}
