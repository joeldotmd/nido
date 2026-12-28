// Changes one thing in a Markdown file's frontmatter and leaves every other character as it was:
// the other fields, comments, order, quoting and line endings. It sets or removes one top-level
// field, or one key under `nido:`, or adds, removes or reorders an item of a list under `nido:`.
// The result is read back and compared with the file before it, as the ID writer does
// (`markdown-id-write.ts`), and an edit that would change what another field or the body reads
// as is refused. Comments aren't read, so that check can't see them; they are
// kept by writing only the edited lines. Works on text only; the caller reads and writes the file.

import { isDeepStrictEqual } from "node:util";
import { isPlainObject } from "../settings/settings-evaluate.js";
import { frontmatterLines, parseFrontmatter } from "../utils/frontmatter.js";
import { isCalendarDate, isDateTime } from "./fields/field-definitions.js";
import { frontmatterBounds } from "./frontmatter-bounds.js";
import {
  editFlow,
  isBlank,
  readFlow,
  type FlowSpelling,
  type FlowValue,
} from "./frontmatter-flow.js";

/**
 * A top-level field can hold text, a number, a boolean, a date, a date and time, or a list of
 * strings. Write dates and times given as `{ date }` without quotes.
 */
export type FrontmatterValue = string | number | boolean | { date: string } | readonly string[];

/**
 * The keys from `nido:` down, and a list's items by their place from 0, so `["fields", "budget"]`
 * is the page's own field `budget`, and `["collection", "views", 1, "layout"]` the layout of a
 * Collection's second view.
 */
export type NidoPath = readonly (string | number)[];

/**
 * One edit. A key under `nido:` is named by its `path`. A rename keeps the key's place, its value
 * and its comment. Removing an item takes it out of its list.
 */
export type FrontmatterEdit =
  | { kind: "set-field"; name: string; value: FrontmatterValue }
  | { kind: "remove-field"; name: string }
  | { kind: "rename-field"; name: string; to: string }
  /** Edit one list entry by its zero-based index. */
  | { kind: "set-field-item"; name: string; at: number; value: string }
  | { kind: "remove-field-item"; name: string; at: number }
  /** Any value YAML can hold, such as a field's definition. */
  | { kind: "set-nido"; path: NidoPath; value: unknown }
  /** The same value at each path, in the order they're written: a key of several items of a list. */
  | { kind: "set-nido-each"; paths: readonly NidoPath[]; value: unknown }
  | { kind: "remove-nido"; path: NidoPath }
  | { kind: "rename-nido"; path: NidoPath; to: string }
  /** Adds an item at the end of the list at `path`, which is made when there is none. */
  | { kind: "add-nido-item"; path: NidoPath; value: unknown }
  /** Puts the list's items in a new order: `order` names each item once, by its place now. */
  | { kind: "order-nido-items"; path: NidoPath; order: readonly number[] };

/**
 * Why an edit was refused: frontmatter that can't be read as fields, no `nido:` block to set a key
 * in (its ID is written first, `markdown-id-write.ts`), a `nido:` block written on one line or
 * under a schema Nido doesn't know, the `nido:` block itself or its `schema` or `id`, which their
 * own writers keep, a value YAML can't hold as given, a rename to a name that is taken, or an edit
 * that would change anything else.
 */
export type FrontmatterEditRefusal =
  | "unreadable"
  | "no-nido-block"
  | "nido-on-one-line"
  | "unknown-schema"
  | "nido-owned"
  | "value"
  | "name-taken"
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
  // A last line of our own, since a text can read differently when it ends the frontmatter.
  let last = ["#"];
  const readWithout = (left: ReadonlySet<Line>) => {
    const kept = lines.filter((line) => !left.has(line)).map((line) => line.text);
    return dataOf(["---", ...kept, ...last, "---", ""].join("\n"))?.data;
  };
  // A text of spaces alone can't be read with a line under it.
  if (readWithout(new Set()) === undefined) last = [];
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
const isComment = (line: string) => /^[ \t]*#/u.test(line);
/** Whether a line holds nothing YAML reads: a blank line or a comment, outside a text. */
const isGap = (line: Line) => !line.inText && (isBlank(line.text) || isComment(line.text));

/** A mapping key at the line's start, written plain, in double quotes or in single quotes. */
const KEY =
  /^(?:"((?:[^"\\]|\\.)*)"|'((?:[^']|'')*)'|([^ \t\r\n#"'?:,[\]{}&*!|>%@`-][^\r\n]*?|[-?:][^ \t\r\n][^\r\n]*?))[ \t]*:(?=[ \t]|$)/u;

/** The key that `text` reads as, with YAML's own escapes, such as `\_`; null when it's no key. */
function readKey(text: string): string | null {
  // Below another key: alone, a name such as `\u00a0#a` is taken for a comment.
  const keys = dataOf(`---\nk:\n  ${text}: x\n---\n`)?.data.k;
  return isPlainObject(keys) ? (Object.keys(keys)[0] ?? null) : null;
}

/** Whether YAML writes `key` on its value's line. A longer key takes `? ` on a line of its own. */
const isLineKey = (key: string) =>
  key.length < 200 || yamlLines({ [key]: null })?.[0]?.startsWith("? ") === false;

/** The key a line starts at `indent` with, as YAML reads it, and where the key's text ends. */
function keyOf(line: string, indent: number): { key: string; keyEnd: number } | null {
  if (indentOf(line) !== indent || isComment(line)) return null;
  const match = KEY.exec(line.slice(indent));
  if (!match) return null;
  const [whole, doubled, single, plain] = match;
  let key = plain ?? "";
  if (doubled !== undefined) {
    const read = doubled.includes("\\") ? readKey(`"${doubled}"`) : doubled;
    if (read === null) return null;
    key = read;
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

/**
 * YAML's lines for `data`, or null when YAML can't hold a value in it. With `blockLevels`, mappings
 * that many levels down are written on one line each, as `budget: {type: number}`.
 */
function yamlLines(data: Record<string, unknown>, blockLevels?: number): string[] | null {
  if (Object.values(data).includes(undefined)) return null;
  const options =
    blockLevels === undefined ? YAML_OPTIONS : { ...YAML_OPTIONS, flowLevel: blockLevels + 2 };
  try {
    return frontmatterLines(data, options);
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
  return "date" in value && (isCalendarDate(value.date) || isDateTime(value.date))
    ? value.date
    : null;
}

/** A key as it's written: plain when YAML reads it back as the same key, else in double quotes. */
function writtenKey(key: string): string {
  const plain = /^[\p{L}\p{N}_][\p{L}\p{N}_ .-]*$/u.test(key) && !key.endsWith(" ");
  const read = plain ? dataOf(`---\n${key}: x\n---\n`)?.data : undefined;
  return read && Object.hasOwn(read, key) ? key : JSON.stringify(key);
}

/** `value` as it's written between brackets, on one line, or null when YAML can't hold it so. */
function flowValue(value: unknown): string | null {
  if (value === undefined) return null;
  // Written as a list's only item, text that holds a comma or a bracket gets its quotes.
  const lines = yamlLines({ k: [value] }, 1) ?? [];
  return lines.length === 1 ? lines[0]!.slice("k: [".length, -1) : null;
}

/** How a value between brackets is spelled and read, for its own writer. */
const FLOW_SPELLING: FlowSpelling = {
  key: writtenKey,
  value: flowValue,
  readKey,
  isEmpty: (text) => readAlone(` ${text}`) === null,
};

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
  if (!oneLine) return /^(?:[ \t]*[|>][-+\d]*)?([ \t]+#[^\n]*)$/u.exec(rest)?.[1] ?? "";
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

/** What an edit does at the end of its path. Adding and ordering items change the list there. */
export type KeyChange =
  | { kind: "set"; value: unknown }
  | { kind: "remove" }
  | { kind: "rename"; to: string }
  | { kind: "append"; value: unknown }
  | { kind: "order"; order: readonly number[] };

/** Whether the change is made to the list at the end of its path, rather than to a key. */
const changesList = (change: KeyChange) => change.kind === "append" || change.kind === "order";

/**
 * `data` with `change` made at `path`. A remove or rename of a key or item that isn't there changes
 * nothing; so does a set of an item that isn't there, which the writer refuses first.
 */
function changedAt(data: unknown, path: NidoPath, change: KeyChange): unknown {
  const [key, ...rest] = path;
  if (key === undefined) {
    const list: unknown[] = Array.isArray(data) ? data : [];
    if (change.kind === "append") return [...list, change.value];
    return change.kind === "order" ? change.order.map((at) => list[at]) : data;
  }
  if (typeof key === "number") {
    if (!Array.isArray(data) || key < 0 || key >= data.length) return data;
    const next: unknown[] = [...data];
    if (rest.length > 0 || changesList(change)) next[key] = changedAt(data[key], rest, change);
    else if (change.kind === "set") next[key] = change.value;
    else if (change.kind === "remove") next.splice(key, 1);
    return next;
  }
  const object = isPlainObject(data) ? data : {};
  if (!Object.hasOwn(object, key) && change.kind !== "set" && change.kind !== "append") {
    return data;
  }
  const next = { ...object };
  if (rest.length > 0 || changesList(change)) setOwn(next, key, changedAt(next[key], rest, change));
  else if (change.kind === "set") setOwn(next, key, change.value);
  else if (change.kind === "remove") delete next[key];
  else if (change.kind === "rename") {
    const renamed: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(object)) {
      setOwn(renamed, name === key ? change.to : name, value);
    }
    return renamed;
  }
  return next;
}

/** An edit at one place. */
type OneEdit = Exclude<FrontmatterEdit, { kind: "set-nido-each" }>;

/** The path from the top of the frontmatter, and the change at its end. */
function pathOf(edit: OneEdit): { path: NidoPath; change: KeyChange } {
  switch (edit.kind) {
    case "set-field":
      return { path: [edit.name], change: { kind: "set", value: expected(edit.value) } };
    case "remove-field":
      return { path: [edit.name], change: { kind: "remove" } };
    case "rename-field":
      return { path: [edit.name], change: { kind: "rename", to: edit.to } };
    case "set-field-item":
      return { path: [edit.name, edit.at], change: { kind: "set", value: edit.value } };
    case "remove-field-item":
      return { path: [edit.name, edit.at], change: { kind: "remove" } };
    case "set-nido":
      return { path: ["nido", ...edit.path], change: { kind: "set", value: edit.value } };
    case "remove-nido":
      return { path: ["nido", ...edit.path], change: { kind: "remove" } };
    case "rename-nido":
      return { path: ["nido", ...edit.path], change: { kind: "rename", to: edit.to } };
    case "add-nido-item":
      return { path: ["nido", ...edit.path], change: { kind: "append", value: edit.value } };
    case "order-nido-items":
      return { path: ["nido", ...edit.path], change: { kind: "order", order: edit.order } };
  }
}

/** The value at `path` in `data`, or undefined. */
function valueAt(data: unknown, path: NidoPath): unknown {
  let value = data;
  for (const key of path) {
    if (typeof key === "number") {
      if (!Array.isArray(value) || key < 0 || key >= value.length) return undefined;
      value = value[key];
    } else {
      if (!isPlainObject(value) || !Object.hasOwn(value, key)) return undefined;
      value = value[key];
    }
  }
  return value;
}

/**
 * Why a path can't be edited as asked, or null: an item that isn't there, or isn't in a list, is
 * set or edited inside, or a rename or new order isn't one. Removing an item that isn't there
 * changes nothing.
 */
function pathProblem(data: unknown, path: NidoPath, change: KeyChange): "value" | null {
  const last = path.length - 1;
  for (const [at, key] of path.entries()) {
    if (typeof key !== "number") continue;
    const list = valueAt(data, path.slice(0, at));
    const there = Array.isArray(list) && Number.isInteger(key) && key >= 0 && key < list.length;
    if (!there && !(at === last && change.kind === "remove")) return "value";
  }
  if (change.kind === "rename" && typeof path[last] === "number") return "value";
  if (change.kind === "set" || change.kind === "append") {
    // A value that is there but isn't a group of keys, or a list to add to, is never replaced.
    for (const [at, key] of path.entries()) {
      const parent = valueAt(data, path.slice(0, at)) ?? {};
      if (typeof key === "string" && !isPlainObject(parent)) return "value";
    }
    if (change.kind === "append" && !Array.isArray(valueAt(data, path) ?? [])) return "value";
  }
  if (change.kind === "order") {
    const list = valueAt(data, path);
    const { order } = change;
    const each = new Set(order);
    const isOrder =
      Array.isArray(list) &&
      order.length === list.length &&
      each.size === order.length &&
      order.every((at) => Number.isInteger(at) && at >= 0 && at < list.length);
    if (!isOrder) return "value";
  }
  return null;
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

/**
 * The edit made to the text, before it's checked, or why it can't be. The rest is what was
 * read of the frontmatter before any edit: `text` can have edits, but only after this one's place.
 */
function editText(
  text: string,
  edit: OneEdit,
  { bounds, top, ...read }: ReadContext,
): FrontmatterEditResult {
  const done = (next: string): FrontmatterEditResult => ({ ok: true, text: next });
  const refused = (reason: FrontmatterEditRefusal): FrontmatterEditResult => ({
    ok: false,
    reason,
  });
  const { eol, lines } = read;
  if (!bounds) {
    if (needsNido(edit)) return refused("no-nido-block");
    if (edit.kind !== "set-field") return done(text);
    const value = writtenValue(edit.value);
    if (value === null) return refused("value");
    return done(`---${eol}${writtenKey(edit.name)}: ${value}${eol}---${eol}${text}`);
  }
  const closing = { start: bounds.closingAt };
  const nido = top.find((key) => key.key === "nido");

  if (edit.kind === "set-field" || edit.kind === "remove-field") {
    const field = top.find((key) => key.key === edit.name);
    if (edit.kind === "remove-field") {
      if (!field) return done(text);
      return done(splice(text, lines, field.from, withItsComments(lines, field.to, 0), [], eol));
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

  if (edit.kind === "rename-field") {
    const field = top.find((key) => key.key === edit.name);
    return done(field ? renamed(text, lines, field, edit.to, eol) : text);
  }

  if (edit.kind === "set-field-item" || edit.kind === "remove-field-item") {
    const all = { from: 0, to: lines.length - 1, depth: 0, owner: null };
    const { path, change } = pathOf(edit);
    return editInside({ ...read, text }, all, path, change, []);
  }

  if (!nido) return needsNido(edit) ? refused("no-nido-block") : done(text);
  if (!isBlockKey(lines[nido.from]!.text, nido.keyEnd)) return refused("nido-on-one-line");
  const { path, change } = pathOf(edit);
  return editInside({ ...read, text }, below(lines, nido), path.slice(1), change);
}

/** Whether an edit adds to the `nido:` block, so a file needs one first. */
const needsNido = (edit: OneEdit) => edit.kind === "set-nido" || edit.kind === "add-nido-item";

/** Whether a key's line has nothing after its colon but a comment, so its value is below it. */
const isBlockKey = (line: string, keyEnd: number) =>
  /^[ \t]*(?:#[^\n]*)?$/u.test(line.slice(keyEnd + 1));

/** The key's line with the key renamed to `to`, the rest of the line kept. */
function renamed(text: string, lines: Line[], key: KeySpan, to: string, eol: string): string {
  const line = lines[key.from]!.text;
  const named = line.slice(0, indentOf(line)) + writtenKey(to) + line.slice(key.keyEnd);
  return splice(text, lines, key.from, key.from, [named], eol);
}

/** The text with `change` made at `path` in the value that starts at `at`, on its key's line. */
function flowEdit(
  { text, eol, flows }: EditContext,
  at: number,
  path: NidoPath,
  change: KeyChange,
): FrontmatterEditResult {
  const value = flows.get(at) ?? readFlow(text, at);
  if (value) flows.set(at, value);
  const next = value && editFlow(text, value, path, change, eol, FLOW_SPELLING);
  return next === null ? { ok: false, reason: "value" } : { ok: true, text: next };
}

type KeySpan = { key: string; keyEnd: number; from: number; to: number };

/**
 * The text being edited, its frontmatter's lines and line ending, its data, and what was read of it
 * so far: the values between brackets by where they start, and a mapping's keys and a list's items
 * by their first line.
 */
type EditContext = {
  text: string;
  lines: Line[];
  eol: string;
  data: Record<string, unknown>;
  flows: Map<number, FlowValue>;
  keys: Map<number, { depth: number; keys: KeySpan[] }>;
  items: Map<number, ReturnType<typeof itemsOf>>;
};

/** A text's frontmatter, read once for all of its edits. */
type ReadContext = Omit<EditContext, "text"> & {
  bounds: ReturnType<typeof frontmatterBounds>;
  top: KeySpan[];
};

/**
 * Where a mapping's keys are written: the lines below a key (`owner`), or a list item's own lines,
 * from its `- ` on. `depth` is the keys' indent when there are none yet.
 */
type Container = { from: number; to: number; depth: number; owner: KeySpan | null };

/** The lines below a key whose value is written on them. */
const below = (lines: Line[], key: KeySpan): Container => ({
  from: key.from + 1,
  to: key.to,
  depth: indentOf(lines[key.from]!.text) + 2,
  owner: key,
});

/** A mapping's keys, with the lines each takes, and their indent. */
function keysIn(lines: Line[], container: Container): { depth: number; keys: KeySpan[] } {
  const inside = lines.slice(container.from, container.to + 1);
  const first = inside.find((line) => !isGap(line));
  const depth = first ? indentOf(first.text) : container.depth;
  const keys = keysAt(inside, depth).map((each) => ({
    ...each,
    from: each.from + container.from,
    to: each.to + container.from,
  }));
  return { depth, keys };
}

/** `lines` written after a key's line instead of the key itself: `k:` dropped, indented at `depth`. */
function placed(lines: string[], from: number, depth: number): string[] {
  return lines.map((line) => " ".repeat(depth) + line.slice(from));
}

/**
 * `value`, a list, written as `key:` and one item after another, each a mapping written one key a
 * line. The key keeps the spelling `name` gives, and the items are indented as `items` says, at the
 * list's indent now when it has one.
 */
function listLines(name: string, value: unknown, keyIndent: number, items: number) {
  const block = yamlLines({ k: value }, 3);
  if (block === null) return null;
  const [first = "", ...rest] = block;
  // js-yaml indents a list's items by 2 under its key, and writes an empty list as `k: []`.
  return [" ".repeat(keyIndent) + name + first.slice("k".length), ...placed(rest, 2, items)];
}

/**
 * The last line of an item or a key that ends at the line `to`, with the comments below it that are
 * indented deeper than its `indent`: they are about it, blank lines between them included.
 */
function withItsComments(lines: Line[], to: number, indent: number): number {
  let last = to;
  for (let i = to + 1; i < lines.length && isGap(lines[i]!); i++) {
    const { text } = lines[i]!;
    if (isBlank(text)) continue;
    if (!isComment(text) || indentOf(text) <= indent) break;
    last = i;
  }
  return last;
}

/** The items of a list written one item a line from `- `, with the lines each takes. */
function itemsOf(lines: Line[], container: Container) {
  const inside = lines.slice(container.from, container.to + 1);
  const first = inside.find((line) => !isGap(line));
  if (!first) return { indent: container.depth, items: [] };
  const indent = indentOf(first.text);
  const isItem = (line: Line) =>
    indentOf(line.text) === indent && /^-(?:[ \t]|$)/u.test(line.text.slice(indent));
  if (!isItem(first)) return null;
  const items: { start: number; from: number; to: number; next: number }[] = [];
  for (let i = container.from; i <= container.to; i++) {
    if (!isItem(lines[i]!)) continue;
    items.push({ start: i, from: i, to: i, next: container.to + 1 });
  }
  // An item starts at the comments right above it, and ends at its last line before the next;
  // blank lines and other comments after it stay its.
  const isAbove = (line: Line) =>
    isGap(line) && isComment(line.text) && indentOf(line.text) <= indent;
  for (const [place, item] of items.entries()) {
    const previous = items[place - 1];
    while (item.start > container.from && isAbove(lines[item.start - 1]!)) item.start--;
    if (previous) previous.next = item.start;
  }
  for (const item of items) {
    for (let i = item.from; i < item.next; i++) {
      if (!isGap(lines[i]!)) item.to = i;
    }
  }
  return { indent, items };
}

/**
 * The text with `change` made at `path` inside `container`, a mapping. `parentPath` is the path to
 * the container from the frontmatter's top, for its data.
 */
function editInside(
  context: EditContext,
  container: Container,
  path: NidoPath,
  change: KeyChange,
  parentPath: NidoPath = ["nido"],
): FrontmatterEditResult {
  const { text, lines, eol } = context;
  const done = (next: string): FrontmatterEditResult => ({ ok: true, text: next });
  const refused: FrontmatterEditResult = { ok: false, reason: "value" };
  const [key = "", ...rest] = path;
  if (typeof key === "number") return refused;
  const { depth, keys } = context.keys.get(container.from) ?? keysIn(lines, container);
  context.keys.set(container.from, { depth, keys });
  const found = keys.find((each) => each.key === key);
  // An entry of a mapping under `nido:` is written on one line, as `budget: {type: number}`.
  const oneLine = parentPath.length > 1 || rest.length > 0;
  const written = (name: string, value: unknown, levels: number) => {
    const block = yamlLines({ [name]: value }, oneLine ? levels : undefined);
    return block?.map((line) => " ".repeat(depth) + line) ?? null;
  };
  // The key is the list being changed, or the list an item named by its place is in.
  const listChange = (changesList(change) && rest.length === 0) || typeof rest[0] === "number";

  if (!found) {
    if (change.kind !== "set" && change.kind !== "append") return done(text);
    let value = changedAt(undefined, rest, change);
    if (change.kind === "set") {
      value = change.value;
      for (const inner of [...rest].reverse()) value = { [String(inner)]: value };
    }
    // A new list's items are mappings written one key a line.
    const added = written(key, value, rest.length + (change.kind === "append" ? 3 : 1));
    if (added === null) return refused;
    const after = lines[withItsComments(lines, container.to, depth)]!;
    return done(
      text.slice(0, after.end) + added.map((line) => line + eol).join("") + text.slice(after.end),
    );
  }

  const keyPath = [...parentPath, key];
  const isBlock = isBlockKey(lines[found.from]!.text, found.keyEnd);
  // A comment on the key's line stays on its first line when the value is written again.
  const commented = ([first, ...others]: string[]) => {
    const { text: line } = lines[found.from]!;
    return [first + trailingComment(line, found.keyEnd, found.from === found.to), ...others];
  };
  const inner = valueAt(context.data, keyPath);
  if (change.kind === "set" && rest.length > 0 && isPlainObject(inner)) {
    // An empty mapping on one line, `fields: {}`, takes its first key on the line below, one key a
    // line. One over several lines may hold comments, so it's changed inside.
    if (!isBlock && found.from === found.to && Object.keys(inner).length === 0) {
      const replaced = written("k", changedAt(inner, rest, change), rest.length + 1);
      if (replaced === null) return refused;
      const name = lines[found.from]!.text.slice(0, found.keyEnd);
      replaced[0] = name + replaced[0]!.slice(depth + "k".length);
      return done(splice(text, lines, found.from, found.to, commented(replaced), eol));
    }
  }
  if (!isBlock && (rest.length > 0 || changesList(change))) {
    // A value written on its key's line is changed inside, every other character kept.
    const at = lines[found.from]!.start + found.keyEnd + 1;
    return flowEdit(context, at, rest, change);
  }
  if (listChange) {
    const name = lines[found.from]!.text.slice(depth, found.keyEnd);
    return editList(context, found, name, rest, change, keyPath);
  }
  if (rest.length > 0) return editInside(context, below(lines, found), rest, change, keyPath);
  if (change.kind === "rename") return done(renamed(text, lines, found, change.to, eol));
  if (change.kind === "remove") {
    const to = withItsComments(lines, found.to, depth);
    if (keys.length === 1) {
      const { owner } = container;
      // The last key of a mapping below `nido:` leaves an empty mapping, not an empty value. A
      // list item keeps at least one key.
      if (owner === null) return refused;
      if (parentPath.length > 1) {
        const line = lines[owner.from]!.text;
        return done(
          splice(text, lines, owner.from, to, [`${line.slice(0, owner.keyEnd)}: {}`], eol),
        );
      }
    }
    return done(splice(text, lines, found.from, to, [], eol));
  }
  if (change.kind !== "set") return refused;
  const replaced = written(key, change.value, 1);
  if (replaced === null) return refused;
  return done(splice(text, lines, found.from, found.to, commented(replaced), eol));
}

/**
 * Whether a list's item is written whole on its `- ` line, as `- {name: Done}`, rather than as a
 * mapping's keys from it, as `- name: Done`.
 */
function isInlineItem(lines: Line[], item: { from: number; to: number }, indent: number) {
  const spaced = `${" ".repeat(indent + 1)}${lines[item.from]!.text.slice(indent + 1)}`;
  const empty = isBlank(spaced) || isComment(spaced);
  return item.from === item.to && !empty && keyOf(spaced, indentOf(spaced)) === null;
}

/**
 * The text with `change` made to the list under `list`, a key whose items are written one after
 * another from `- `, or to an item named by its place, the first of `path`. `name` is the key as
 * it's spelled.
 */
function editList(
  context: EditContext,
  list: KeySpan,
  name: string,
  path: NidoPath,
  change: KeyChange,
  listPath: NidoPath,
): FrontmatterEditResult {
  const { text, lines, eol } = context;
  const done = (next: string): FrontmatterEditResult => ({ ok: true, text: next });
  const refused: FrontmatterEditResult = { ok: false, reason: "value" };
  const keyIndent = indentOf(lines[list.from]!.text);
  const inList = below(lines, list);
  const found = context.items.get(inList.from) ?? itemsOf(lines, inList);
  context.items.set(inList.from, found);
  if (found === null) return refused;
  const { indent, items } = found;
  const last = withItsComments(lines, list.to, indent);
  /** Lines for one item, a mapping written one key a line. */
  const itemLines = (value: unknown) => listLines("", [value], 0, indent)?.slice(1) ?? null;
  const [at, ...rest] = path;

  if (at === undefined) {
    if (change.kind === "append") {
      // When every item is written on one line, as `- {name: Done}`, the new one is too.
      const oneLine = yamlLines({ k: change.value }, 1);
      const inline = items.length > 0 && items.every((each) => isInlineItem(lines, each, indent));
      const added =
        inline && oneLine?.length === 1
          ? [`${" ".repeat(indent)}- ${oneLine[0]!.slice("k: ".length)}`]
          : itemLines(change.value);
      if (added === null) return refused;
      const after = lines[last]!;
      return done(
        text.slice(0, after.end) + added.map((line) => line + eol).join("") + text.slice(after.end),
      );
    }
    if (change.kind !== "order" || items.length === 0) return refused;
    const chunk = ({ start, next }: { start: number; next: number }) =>
      text.slice(lines[start]!.start, lines[next > list.to ? last : next - 1]!.end);
    const start = lines[items[0]!.start]!.start;
    const end = lines[last]!.end;
    const ordered = change.order.map((each) => items[each]!);
    if (ordered.some((item) => item === undefined)) return refused;
    return done(text.slice(0, start) + ordered.map(chunk).join("") + text.slice(end));
  }

  if (typeof at !== "number") return refused;
  const item = items[at];
  if (!item) return change.kind === "remove" && rest.length === 0 ? done(text) : refused;
  const itemPath = [...listPath, at];

  if (rest.length === 0) {
    if (change.kind === "remove") {
      // The last item leaves an empty list.
      if (items.length === 1) {
        return done(
          splice(text, lines, list.from, last, [`${" ".repeat(keyIndent)}${name}: []`], eol),
        );
      }
      const to = withItsComments(lines, item.to, indent);
      return done(splice(text, lines, item.from, to, [], eol));
    }
    if (change.kind !== "set") return refused;
    const replaced = itemLines(change.value);
    if (replaced === null) return refused;
    // Preserve the trailing comment when replacing a single-line item.
    if (item.from === item.to) {
      replaced[0] += trailingComment(lines[item.from]!.text, indent, true);
    }
    return done(splice(text, lines, item.from, item.to, replaced, eol));
  }

  const line = lines[item.from]!;
  const dash = line.start + indent;
  const afterDash = line.text.slice(indent + 1);
  if (isBlank(afterDash) || isComment(afterDash)) {
    // A mapping that starts on the line below its `- `.
    const container = { from: item.from + 1, to: item.to, depth: indent + 2, owner: null };
    return editInside(context, container, rest, change, itemPath);
  }
  // The item's first key is on its `- ` line: read with a space for the `-`, the lines line up as
  // a mapping's keys, and the `-` is put back after the edit.
  const spaced = text.slice(0, dash) + " " + text.slice(dash + 1);
  const spacedLines = lines.map((each, i) =>
    i === item.from
      ? { ...each, text: spaced.slice(each.start, each.start + each.text.length) }
      : each,
  );
  const depth = indentOf(spacedLines[item.from]!.text);
  if (keyOf(spacedLines[item.from]!.text, depth) !== null) {
    const container = { from: item.from, to: item.to, depth, owner: null };
    const made = editInside(
      { ...context, text: spaced, lines: spacedLines },
      container,
      rest,
      change,
      itemPath,
    );
    if (!made.ok) return made;
    if (made.text[dash] !== " ") return refused;
    return done(made.text.slice(0, dash) + "-" + made.text.slice(dash + 1));
  }
  // An item written between brackets, as `- {name: All}`, is changed inside.
  return flowEdit(context, dash + 1, rest, change);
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
  const edits: OneEdit[] =
    edit.kind === "set-nido-each"
      ? edit.paths.map((path) => ({ kind: "set-nido", path, value: edit.value }))
      : [edit];
  for (const each of edits) {
    const { path, change } = pathOf(each);
    const nidoEdit = "path" in each && path.length > 1;
    const owned = nidoEdit ? NIDO_OWNED.has(String(path[1])) : path[0] === "nido";
    if (owned || (change.kind === "rename" && !nidoEdit && change.to === "nido")) {
      return { ok: false, reason: "nido-owned" };
    }
  }
  const before = dataOf(text);
  const bounds = frontmatterBounds(text);
  // Text the reader finds frontmatter in, where this writer finds none, is left alone.
  if (before === null || (!bounds && before.content !== text)) {
    return { ok: false, reason: "unreadable" };
  }
  // The data as the result must read, and the edits that change it.
  let expectedData: unknown = before.data;
  const changing: OneEdit[] = [];
  for (const each of edits) {
    const { path, change } = pathOf(each);
    const { nido } = before.data;
    if ("path" in each && path.length > 1 && nido !== undefined) {
      if (nido !== null && !isPlainObject(nido)) return { ok: false, reason: "nido-on-one-line" };
      if (nido?.schema !== "nido.page.v1") return { ok: false, reason: "unknown-schema" };
    }
    const named = change.kind === "rename" ? [change.to] : change.kind === "remove" ? [] : path;
    if (named.some((key) => typeof key === "string" && !isLineKey(key))) {
      return { ok: false, reason: "value" };
    }
    const problem = pathProblem(expectedData, path, change);
    if (problem) return { ok: false, reason: problem };
    const holder = path.slice(0, -1);
    const parent = valueAt(expectedData, holder);
    if (change.kind === "rename" && change.to !== path.at(-1)) {
      if (isPlainObject(parent) && Object.hasOwn(parent, change.to)) {
        return { ok: false, reason: "name-taken" };
      }
    }
    const next = changedAt(expectedData, path, change);
    if (isDeepStrictEqual(parent, valueAt(next, holder))) continue;
    expectedData = next;
    changing.push(each);
  }
  if (changing.length === 0) return { ok: true, text };
  const eol = /^[^\n]*\r\n/u.test(text) ? "\r\n" : "\n";
  const lines = bounds ? linesBetween(text, text.indexOf("\n") + 1, bounds.closingAt) : [];
  const read: ReadContext = {
    eol,
    data: before.data,
    bounds,
    lines,
    top: keysAt(lines, 0),
    flows: new Map(),
    keys: new Map(),
    items: new Map(),
  };
  let edited = text;
  // The last first, so the places of the others stay as they were read.
  for (const each of changing.reverse()) {
    const made = editText(edited, each, read);
    if (!made.ok) return made;
    edited = made.text;
  }
  const after = dataOf(edited);
  const same =
    after !== null &&
    after.content === before.content &&
    isDeepStrictEqual(after.data, expectedData);
  return same ? { ok: true, text: edited } : { ok: false, reason: "changes-more" };
}
