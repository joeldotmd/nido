// Changes one thing in a Markdown file's frontmatter and leaves every other character as it was:
// the other fields, comments, order, quoting and line endings. It sets or removes one top-level
// field, or one key under `nido:`. The result is read back and compared with the file before it,
// as the ID writer does (`markdown-id-write.ts`), and an edit that would change what another field
// or the body reads as is refused. Comments aren't read, so that check can't see them; they are
// kept by writing only the edited lines. Works on text only; the caller reads and writes the file.

import matter from "@11ty/gray-matter";
import { isDeepStrictEqual } from "node:util";
import { isPlainObject } from "../settings/settings-evaluate.js";
import { parseFrontmatter } from "../utils/frontmatter.js";
import { isCalendarDate } from "./fields/field-definitions.js";
import { frontmatterBounds } from "./frontmatter-bounds.js";

/** A top-level value: text, a number, `true` or `false`, a date, or a list of words. */
export type FrontmatterValue = string | number | boolean | { date: string } | readonly string[];

export type FrontmatterEdit =
  | { kind: "set-field"; name: string; value: FrontmatterValue }
  | { kind: "remove-field"; name: string }
  /** Any value YAML can hold, such as a Collection's fields. */
  | { kind: "set-nido"; key: string; value: unknown }
  | { kind: "remove-nido"; key: string };

/**
 * Why an edit was refused: frontmatter that can't be read as fields, no `nido:` block to set a key
 * in (its ID is written first, `markdown-id-write.ts`), a `nido:` block written on one line or
 * under a schema Nido doesn't know, the `nido:` block itself or its `schema` or `id`, which their
 * own writers keep, a value YAML can't hold as given, or an edit that would change anything else.
 */
export type FrontmatterEditRefusal =
  | "unreadable"
  | "no-nido-block"
  | "nido-on-one-line"
  | "unknown-schema"
  | "nido-owned"
  | "value"
  | "changes-more";

export type FrontmatterEditResult =
  { ok: true; text: string } | { ok: false; reason: FrontmatterEditRefusal };

/**
 * A line and where it starts in the text; `text` has no line break. `inText` marks a blank line or
 * one that starts with `#` that is part of a text over several lines, not a gap or a comment.
 */
interface Line {
  start: number;
  end: number;
  text: string;
  inText: boolean;
}

/** The frontmatter's lines, between the opening and closing `---`. */
function linesBetween(text: string, from: number, to: number): Line[] {
  const lines: Line[] = [];
  let start = from;
  while (start < to) {
    const next = text.indexOf("\n", start);
    const end = next === -1 || next >= to ? to : next + 1;
    lines.push({ start, end, text: text.slice(start, end).replace(/\r?\n$/u, ""), inText: false });
    start = end;
  }
  markText(lines);
  return lines;
}

/**
 * Marks the blank and `#` lines that are part of a text: the frontmatter reads differently, or not
 * at all, without them. Where such lines follow each other, the text's own come first.
 */
function markText(lines: Line[]) {
  const readWithout = (left: ReadonlySet<Line>) => {
    const kept = lines.filter((line) => !left.has(line)).map((line) => line.text);
    // A last line of our own, since a text can read differently when it ends the frontmatter.
    return dataOf(["---", ...kept, "#", "---", ""].join("\n"))?.data;
  };
  const whole = readWithout(new Set());
  const same = (left: Line[]) => isDeepStrictEqual(readWithout(new Set(left)), whole);
  if (same(lines.filter(isGap))) return;
  for (let from = 0; from < lines.length; from++) {
    let to = from;
    while (to < lines.length && isGap(lines[to]!)) to++;
    if (to === from) continue;
    const run = lines.slice(from, to);
    from = to;
    // Only a key or a list item can end the text above it; under any other line the text goes on.
    const next = lines[to]?.text;
    if (next !== undefined && !/:|^[ \t]*[-?]/u.test(next)) continue;
    let [text, tried] = [0, run.length];
    if (same(run)) continue;
    // The fewest first lines without which the rest can go.
    while (text < tried) {
      const middle = Math.floor((text + tried) / 2);
      if (same(run.slice(middle))) tried = middle;
      else text = middle + 1;
    }
    for (const line of run.slice(0, text)) line.inText = true;
  }
}

const indentOf = (line: string) => /^[ \t]*/u.exec(line)?.[0].length ?? 0;
const isBlank = (line: string) => line.trim() === "";
const isComment = (line: string) => line.trim().startsWith("#");
/** Whether a line holds nothing YAML reads: a blank line or a comment, outside a text. */
const isGap = (line: Line) => !line.inText && (isBlank(line.text) || isComment(line.text));

/** A mapping key at the line's start, written plain, in double quotes or in single quotes. */
const KEY =
  /^(?:"((?:[^"\\]|\\.)*)"|'((?:[^']|'')*)'|([^\s#"'?:,[\]{}&*!|>%@`-][^\r\n]*?|-[^\s\r\n][^\r\n]*?))[ \t]*:(?=[ \t]|$)/u;

/** The key a line starts at `indent` with, as YAML reads it, and where the key's text ends. */
function keyOf(line: string, indent: number): { key: string; keyEnd: number } | null {
  if (indentOf(line) !== indent || isComment(line)) return null;
  const match = KEY.exec(line.slice(indent));
  if (!match) return null;
  const [whole, doubled, single, plain] = match;
  let key = plain?.trimEnd() ?? "";
  if (doubled !== undefined) {
    try {
      key = String(JSON.parse(`"${doubled}"`));
    } catch {
      return null;
    }
  } else if (single !== undefined) {
    key = single.replaceAll("''", "'");
  }
  return { key, keyEnd: indent + whole.length - 1 };
}

/**
 * The lines a key at `indent` takes, from its own line to the last line of its value: deeper lines,
 * a list written at the key's own indent, and blank lines inside them.
 */
function keySpan(lines: Line[], at: number, indent: number): { from: number; to: number } {
  let last = at;
  for (let i = at + 1; i < lines.length; i++) {
    const { text, inText } = lines[i]!;
    // A blank line or a comment belongs to the value only when more of it follows.
    if (isGap(lines[i]!)) continue;
    const deeper = indentOf(text) > indent;
    const listItem = indentOf(text) === indent && /^-(?:[ \t]|$)/u.test(text.slice(indent));
    if (!inText && !deeper && !listItem) break;
    last = i;
  }
  return { from: at, to: last };
}

/** The keys at `indent` among `lines`, with the lines each takes. */
function keysAt(lines: Line[], indent: number) {
  const keys: { key: string; keyEnd: number; from: number; to: number }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const found = keyOf(lines[i]!.text, indent);
    if (!found) continue;
    const span = keySpan(lines, i, indent);
    keys.push({ ...found, ...span });
    i = span.to;
  }
  return keys;
}

/**
 * Long text stays on one line, as it was typed, rather than folded at 80 characters. gray-matter
 * hands its options to the YAML writer, though its types name only its own; the test of long text
 * checks it. A value used twice is written twice, with no anchor for people to edit around.
 */
const YAML_OPTIONS = { language: "yaml", lineWidth: -1, noRefs: true };

/** YAML's lines for `data`, or null when YAML can't hold a value in it. */
function yamlLines(data: Record<string, unknown>): string[] | null {
  if (Object.values(data).includes(undefined)) return null;
  try {
    return matter.stringify("", data, YAML_OPTIONS).split("\n").slice(1, -3);
  } catch {
    return null;
  }
}

/** YAML's own spelling of `value` alone, on one line, or null when it takes more. */
function dumped(value: unknown): string | null {
  const lines = yamlLines({ value }) ?? [];
  const line = lines[0];
  return lines.length === 1 && line?.startsWith("value: ") ? line.slice("value: ".length) : null;
}

/** `text` as YAML reads it back as that text: plain, in quotes, or in double quotes. */
function textValue(text: string, inList: boolean): string {
  const spelled = dumped(text);
  // A list's own commas and brackets end a word written plain.
  if (spelled === null || (inList && /[,[\]{}]/u.test(spelled))) return JSON.stringify(text);
  return spelled;
}

/** How `value` is written after its key, or null when YAML can't hold it as given. */
function writtenValue(value: FrontmatterValue): string | null {
  if (typeof value === "string") return textValue(value, false);
  if (typeof value === "number") {
    if (Object.is(value, -0)) return "-0";
    return Number.isFinite(value) ? String(value) : null;
  }
  if (typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    return `[${value.map((item: string) => textValue(item, true)).join(", ")}]`;
  }
  return "date" in value && isCalendarDate(value.date) ? value.date : null;
}

/** A key as it's written: plain when YAML reads it back as the same key, else in double quotes. */
function writtenKey(key: string): string {
  const plain = /^[\p{L}\p{N}_][\p{L}\p{N}_ .-]*$/u.test(key) && !key.endsWith(" ");
  const read = plain ? dataOf(`---\n${key}: x\n---\n`)?.data : undefined;
  return read && Object.hasOwn(read, key) ? key : JSON.stringify(key);
}

/** What the edited value reads as, to check the result against. */
function expected(value: FrontmatterValue): unknown {
  if (typeof value === "object" && !Array.isArray(value) && "date" in value) return value.date;
  return value;
}

/** What `value`, written after a key, reads as; `undefined` when it can't be read. */
function readAlone(value: string): unknown {
  return dataOf(`---\nvalue:${value}\n---\n`)?.data.value;
}

/**
 * A comment on a key's own line, with the spaces before it. After a value on that line, it is kept
 * only where the line without it reads as the same value, so a `#` inside quotes stays the value's.
 */
function trailingComment(line: string, keyEnd: number, oneLine: boolean): string {
  const rest = line.slice(keyEnd + 1);
  // A text over several lines can start with `|` or `>` on the key's line, before the comment.
  if (!oneLine) return /^(?:[ \t]*[|>][-+\d]*)?([ \t]+#.*)$/u.exec(rest)?.[1] ?? "";
  const whole = readAlone(rest);
  for (const { index } of rest.matchAll(/[ \t]+#/gu)) {
    const value = rest.slice(0, index);
    if (isDeepStrictEqual(readAlone(value), whole)) return rest.slice(index);
  }
  return "";
}

/** Sets `key` as the object's own key, also when it is named `__proto__`. */
function setOwn(data: Record<string, unknown>, key: string, value: unknown) {
  Object.defineProperty(data, key, { value, writable: true, enumerable: true, configurable: true });
}

/** The frontmatter's data with the edit made, as the result must read. */
function editedData(data: Record<string, unknown>, edit: FrontmatterEdit): Record<string, unknown> {
  if (edit.kind === "remove-nido" && data.nido === undefined) return data;
  const next = { ...data };
  if (edit.kind === "set-field") setOwn(next, edit.name, expected(edit.value));
  else if (edit.kind === "remove-field") delete next[edit.name];
  else {
    const nido = isPlainObject(data.nido) ? { ...data.nido } : {};
    if (edit.kind === "set-nido") setOwn(nido, edit.key, edit.value);
    else delete nido[edit.key];
    next.nido = nido;
  }
  return next;
}

/** The frontmatter's data, or null when it can't be read as fields. */
function dataOf(text: string): { data: Record<string, unknown>; content: string } | null {
  try {
    const { data, content } = parseFrontmatter(text);
    return isPlainObject(data) ? { data, content } : null;
  } catch {
    return null;
  }
}

/** `text` with `lines` from `from` to `to` replaced by `added`, each line ending in `eol`. */
function splice(
  text: string,
  lines: Line[],
  from: number,
  to: number,
  added: string[],
  eol: string,
) {
  const start = lines[from]?.start ?? 0;
  const end = lines[to]?.end ?? start;
  return text.slice(0, start) + added.map((line) => line + eol).join("") + text.slice(end);
}

/** The edit made to the text, before it's checked, or why it can't be. */
function editText(text: string, edit: FrontmatterEdit, eol: string): FrontmatterEditResult {
  const done = (next: string): FrontmatterEditResult => ({ ok: true, text: next });
  const refused = (reason: FrontmatterEditRefusal): FrontmatterEditResult => ({
    ok: false,
    reason,
  });
  const bounds = frontmatterBounds(text);
  if (!bounds) {
    if (edit.kind === "set-nido") return refused("no-nido-block");
    if (edit.kind !== "set-field") return done(text);
    const value = writtenValue(edit.value);
    if (value === null) return refused("value");
    return done(`---${eol}${writtenKey(edit.name)}: ${value}${eol}---${eol}${text}`);
  }
  const opening = text.indexOf("\n") + 1;
  const lines = linesBetween(text, opening, bounds.closingAt);
  const closing = { start: bounds.closingAt };
  const top = keysAt(lines, 0);
  const nido = top.find((key) => key.key === "nido");

  if (edit.kind === "set-field" || edit.kind === "remove-field") {
    const field = top.find((key) => key.key === edit.name);
    if (edit.kind === "remove-field") {
      return done(field ? splice(text, lines, field.from, field.to, [], eol) : text);
    }
    const value = writtenValue(edit.value);
    if (value === null) return refused("value");
    if (field) {
      const line = lines[field.from]!.text;
      // The key keeps its spelling, and a comment on its line stays.
      const comment = trailingComment(line, field.keyEnd, field.from === field.to);
      const key = line.slice(0, field.keyEnd);
      return done(splice(text, lines, field.from, field.to, [`${key}: ${value}${comment}`], eol));
    }
    // A new field goes before `nido:`, so the values stay at the top.
    const at = nido ? lines[nido.from]! : closing;
    return done(
      text.slice(0, at.start) + `${writtenKey(edit.name)}: ${value}${eol}` + text.slice(at.start),
    );
  }

  if (!nido) return edit.kind === "remove-nido" ? done(text) : refused("no-nido-block");
  const afterKey = lines[nido.from]!.text.slice(nido.keyEnd + 1);
  if (!/^[ \t]*(?:#.*)?$/u.test(afterKey)) return refused("nido-on-one-line");
  const inside = lines.slice(nido.from + 1, nido.to + 1);
  const indent = inside.find((line) => !isGap(line));
  const depth = indent ? indentOf(indent.text) : 2;
  const keys = keysAt(inside, depth).map((key) => ({
    ...key,
    from: key.from + nido.from + 1,
    to: key.to + nido.from + 1,
  }));
  const found = keys.find((key) => key.key === edit.key);
  if (edit.kind === "remove-nido") {
    return done(found ? splice(text, lines, found.from, found.to, [], eol) : text);
  }
  const block = yamlLines({ [edit.key]: edit.value });
  if (block === null) return refused("value");
  const added = block.map((line) => " ".repeat(depth) + line);
  if (found) return done(splice(text, lines, found.from, found.to, added, eol));
  const after = lines[nido.to]!;
  return done(
    text.slice(0, after.end) + added.map((line) => line + eol).join("") + text.slice(after.end),
  );
}

/** The keys under `nido:` that their own writers keep: Nido's schema and the page's ID. */
const NIDO_OWNED = new Set(["schema", "id"]);

/**
 * `text` with `edit` made, every other character kept, or why it was refused. A file with no
 * frontmatter gets one for a new field. A key under `nido:` is changed only under
 * `schema: nido.page.v1`, since a newer schema Nido doesn't know is never rewritten. `text` has no
 * BOM.
 */
export function editFrontmatter(text: string, edit: FrontmatterEdit): FrontmatterEditResult {
  const eol = /^[^\n]*\r\n/u.test(text) ? "\r\n" : "\n";
  const nidoEdit = edit.kind === "set-nido" || edit.kind === "remove-nido";
  if (nidoEdit ? NIDO_OWNED.has(edit.key) : edit.name === "nido") {
    return { ok: false, reason: "nido-owned" };
  }
  const before = dataOf(text);
  // Text the reader finds frontmatter in, where this writer finds none, is left alone.
  if (before === null || (!frontmatterBounds(text) && before.content !== text)) {
    return { ok: false, reason: "unreadable" };
  }
  const nido = before.data.nido;
  if (nidoEdit && nido !== undefined) {
    if (nido !== null && !isPlainObject(nido)) return { ok: false, reason: "nido-on-one-line" };
    if (nido?.schema !== "nido.page.v1") return { ok: false, reason: "unknown-schema" };
  }
  if (isDeepStrictEqual(before.data, editedData(before.data, edit))) return { ok: true, text };
  const made = editText(text, edit, eol);
  if (!made.ok) return made;
  const next = made.text;
  const after = dataOf(next);
  const same =
    after !== null &&
    after.content === before.content &&
    isDeepStrictEqual(after.data, editedData(before.data, edit));
  return same ? { ok: true, text: next } : { ok: false, reason: "changes-more" };
}
