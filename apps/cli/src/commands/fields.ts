// `nido fields`, `nido set` and `nido unset`: read a page's fields, and set or clear one, through
// Core, so a change follows the field's type and choices as in the Web app.

import {
  allOf,
  isCalendarDate,
  readDateRange,
  readPageFieldsAt,
  replaceControlCharacters,
  savePageField,
  type FieldType,
  type FieldValue,
  type FrontmatterEditRefusal,
  type FrontmatterValue,
  type PageField,
  type PageFieldSaveOutcome,
} from "@nido/core";
import { relative, resolve, sep } from "node:path";
import { turnsIn } from "../nest-turn.js";
import { resultsOutput } from "../ui/results-output.js";
import { danger, secondary, success, warning } from "../ui/style.js";
import { relativeNestPath, requireNestRoot } from "./content-catalog.js";
import { readErrorMessage, readErrorReason } from "./content-read.js";

export type FieldsCommandDeps = {
  /** Saves the field: Core's own save, unless a test gives another. */
  save?: typeof savePageField;
  /** The folder the path is typed from. */
  cwd: string;
  print(line: string): void;
  printError(line: string): void;
};

export const TYPE_LABELS: Readonly<Record<FieldType, string>> = {
  text: "Text",
  number: "Number",
  checkbox: "Checkbox",
  date: "Date",
  "date-time": "Date and time",
  "date-range": "Date range",
  "single-choice": "Single choice",
  "multi-choice": "Multi choice",
  status: "Status",
  url: "URL",
  email: "Email",
  phone: "Phone",
};

/** `text` on one line, with no control characters to reach the terminal. */
export const oneLine = (text: string) => replaceControlCharacters(text).trim();

/** A value as it prints, on one line; null for an empty one. */
export function shownValue(value: FieldValue): string | null {
  const text = writtenText(value);
  return text === null ? null : oneLine(text);
}

/** Limit displayed JSON because YAML aliases can expand a small value or create cycles. */
const MOST_SHOWN = 2000;

/** `value` as JSON, cut when it's longer than `MOST_SHOWN`. */
function shownJson(value: unknown): string {
  let text = "";
  const add = (part: string) => {
    text += part;
    return text.length <= MOST_SHOWN;
  };
  // Stop as soon as the output reaches the limit, even inside a circular list or map.
  const list = <Item>(items: readonly Item[], each: (item: Item) => boolean) =>
    items.every((item, at) => (at === 0 || add(",")) && each(item));
  const write = (part: unknown): boolean => {
    if (Array.isArray(part)) return add("[") && list(part, write) && add("]");
    if (typeof part === "object" && part !== null) {
      const entry = ([key, held]: [string, unknown]) =>
        add(`${JSON.stringify(key)}:`) && write(held);
      return add("{") && list(Object.entries(part), entry) && add("}");
    }
    return add(JSON.stringify(part) ?? "null");
  };
  return write(value) ? text : `${text.slice(0, MOST_SHOWN)}…`;
}

function writtenText(value: FieldValue): string | null {
  switch (value.kind) {
    case "empty":
      return null;
    case "text":
      return value.text;
    case "url":
      return value.url;
    case "number":
      return String(value.number);
    case "checkbox":
      return String(value.checked);
    case "date":
      return value.date;
    case "date-time":
      return value.dateTime;
    case "date-range":
      // A range with no end prints just the start, without a trailing slash.
      return value.end === null ? value.start : `${value.start}/${value.end}`;
    case "email":
      return value.email;
    case "phone":
      return value.phone;
    case "choice":
      return value.choice;
    case "choices":
      return value.choices.join(", ");
    case "written":
      return typeof value.written === "string" ? value.written : shownJson(value.written);
  }
}

/** One line per field: its name, its value or "Empty", and its type when it has one. */
function fieldLines(fields: readonly PageField[]): string[] {
  const width = Math.max(...fields.map((field) => field.name.length));
  return fields.map((field) => {
    const value = shownValue(field.value);
    const type = field.definition ? ` ${secondary(`(${TYPE_LABELS[field.definition.type]})`)}` : "";
    return `${oneLine(field.name).padEnd(width)}  ${value ?? secondary("Empty")}${type}`;
  });
}

/** Print fields to stdout and report problems reading them on stderr. */
export async function runFieldsCommand(
  inputPath: string,
  deps: FieldsCommandDeps,
): Promise<boolean> {
  try {
    const nestRoot = await requireNestRoot(deps.cwd);
    const read = await readPageFieldsAt(nestRoot, relativeNestPath(nestRoot, inputPath, deps.cwd));
    if (read.fields.length === 0) deps.print("No fields.");
    else for (const line of fieldLines(read.fields)) deps.print(line);
    for (const issue of read.issues) deps.printError(warning(oneLine(issue.message)));
    return true;
  } catch (error) {
    deps.printError(danger(readErrorMessage(error, inputPath)));
    return false;
  }
}

/** Whether `text` is written as a date, a date and time, or a range of either. */
function isDateText(text: string): boolean {
  const range = readDateRange(text);
  return range !== null && range !== "ends-first";
}

/** A kind of value read from the page, for a field with no type. */
type HeldType = "text" | "checkbox" | "multi-choice" | "held-number" | "date-text" | "unknown";

/**
 * The type to read a new value as when the field has none: the kind of value it holds now, so a
 * number or a date doesn't turn into text. "unknown" for a list or a map that `set` can't write.
 */
function heldType(value: FieldValue | undefined): HeldType {
  const held = value?.kind === "written" ? value.written : undefined;
  if (typeof held === "number") return "held-number";
  if (typeof held === "boolean") return "checkbox";
  if (typeof held === "string") return isDateText(held) ? "date-text" : "text";
  if (held === undefined) return "text";
  return Array.isArray(held) && held.every((each) => typeof each === "string")
    ? "multi-choice"
    : "unknown";
}

/** Convert the arguments to a field value or explain why they don't fit. */
function typedValue(
  type: FieldType | HeldType,
  values: readonly string[],
): { value: FrontmatterValue } | { problem: string } {
  if (type === "unknown") return { problem: "it holds a list or a map that can't be set here." };
  if (type === "multi-choice") return { value: [...new Set(values)] };
  const [value] = values;
  if (values.length !== 1 || value === undefined) {
    return { problem: "it takes one value. Put a value with spaces in quotes." };
  }
  if (type === "number" || type === "held-number") {
    const number = Number(value);
    if (value.trim() === "" || !Number.isFinite(number)) {
      return { problem: `“${oneLine(value)}” isn't a number.` };
    }
    // With no type, `1.10` or `00601` may be a version or a code, which a number would change.
    if (type === "held-number" && String(number) !== value) {
      return {
        problem: `“${oneLine(value)}” would be saved as ${number}. To save it as text, unset the field first.`,
      };
    }
    return { value: number };
  }
  if (type === "checkbox") {
    if (value === "true" || value === "false") return { value: value === "true" };
    return { problem: `“${oneLine(value)}” isn't true or false.` };
  }
  if (type === "date" || type === "date-text") {
    if (!(type === "date" ? isCalendarDate(value) : isDateText(value))) {
      return { problem: `“${oneLine(value)}” isn't a date as 2027-01-15.` };
    }
    // A single date needs this form to stay without quotes. A range with both ends doesn't.
    return { value: value.includes("/") ? value : { date: value } };
  }
  return { value };
}

/** A saved value as it prints, on one line. */
function savedText(value: FrontmatterValue): string {
  if (typeof value === "string") return oneLine(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "date" in value ? value.date : value.map(oneLine).join(", ");
}

/** The sentence that names the choices a save added to the field, after a space; "" for none. */
const addedText = (added: readonly string[]) =>
  added.length === 0 ? "" : ` Added ${allOf(added.map(oneLine))} to its choices.`;

/** Why a save didn't write, as the end of an "Unable to …" sentence. */
function refusalReason(
  outcome: Exclude<PageFieldSaveOutcome, { status: "saved" }>,
  name: string,
  typed: readonly string[],
  pathOf: (nestPath: string) => string,
): string {
  switch (outcome.status) {
    case "send-start-text":
    case "start-text-mismatch":
    case "field-changed":
    case "changed-again":
      return "the page changed while it was being saved. Run the command again.";
    case "read-only": {
      // The page, and the Collection's page when a choice is added to its field.
      const files = allOf(outcome.paths.map((path) => `\`${pathOf(path)}\``));
      return `${files} ${outcome.paths.length === 1 ? "is" : "are"} read-only.`;
    }
    case "not-permitted":
      return "the system didn't allow the change.";
    case "refused":
      break;
  }
  switch (outcome.reason) {
    case "not-a-field":
      return notAFieldReason(name);
    case "doesnt-fit":
      return `“${oneLine(typed.join(" "))}” doesn't fit its type.`;
    case "collection-unreadable":
      return "the folder's `page.md` can't be read in full, so the field's type isn't known.";
    default:
      return frontmatterRefusalReason(outcome.reason);
  }
}

/** Why `name` isn't a field: the title, Nido's own block, or one of Chats' own on a chat. */
export function notAFieldReason(name: string): string {
  if (name === "title") return "`title` is the page's title, not a field.";
  if (name === "nido") return "`nido` is Nido's own block, not a field.";
  // Core refuses any other name only on a chat, for the fields Chats writes.
  return `\`${oneLine(name)}\` is the chat's own, kept by Chats, not a field.`;
}

/** Why the careful frontmatter writer refused, as the end of an "Unable to …" sentence. */
export function frontmatterRefusalReason(reason: FrontmatterEditRefusal): string {
  switch (reason) {
    case "unreadable":
      return "its frontmatter can't be read.";
    case "value":
      return "the value can't be written as given.";
    case "no-nido-block":
    case "nido-on-one-line":
    case "unknown-schema":
    case "nido-owned":
    case "name-taken":
    case "changes-more":
      return "Nido can't change it without changing something else in the frontmatter.";
  }
}

type Change = { action: "set"; values: readonly string[] } | { action: "unset" };

/** Sets or clears the field `name` of the page at `inputPath`. */
async function changeField(
  inputPath: string,
  name: string,
  change: Change,
  deps: FieldsCommandDeps,
): Promise<boolean> {
  const doing = `${change.action} \`${oneLine(name)}\` in \`${inputPath}\``;
  const unable = (reason: string) => deps.printError(danger(`Unable to ${doing}: ${reason}`));
  if (name.trim() === "") {
    deps.printError(
      danger(`Unable to ${change.action} a field in \`${inputPath}\`: it needs a name.`),
    );
    return false;
  }
  const typed =
    change.action === "set"
      ? change.values.map((value) => value.trim()).filter((value) => value !== "")
      : [];
  // Core treats an empty value as a request to clear the field. Require an explicit unset here.
  if (change.action === "set" && typed.length === 0) {
    unable("an empty value clears it. Run `nido unset` with the same page and field instead.");
    return false;
  }
  try {
    const nestRoot = await requireNestRoot(deps.cwd);
    const path = relativeNestPath(nestRoot, inputPath, deps.cwd);
    const inTurn = turnsIn({ nestRoot, doing, printError: deps.printError });
    // Read the page once we have the turn so an edit during the wait doesn't cause the save to
    // fail.
    return await inTurn({ kind: "together" }, async () => {
      const read = await readPageFieldsAt(nestRoot, path);
      const before = read.fields.find((field) => field.name === name);
      let value: FrontmatterValue | null = null;
      if (change.action === "set") {
        const made = typedValue(before?.definition?.type ?? heldType(before?.value), typed);
        if ("problem" in made) {
          unable(made.problem);
          return false;
        }
        value = made.value;
      }
      const outcome = await (deps.save ?? savePageField)(nestRoot, path, {
        revision: read.revision,
        name,
        value,
      });
      if (outcome.status !== "saved") {
        // Paths print from the folder the command runs in, as typed.
        const pathOf = (nestPath: string) =>
          relative(deps.cwd, resolve(nestRoot, nestPath)).split(sep).join("/") || ".";
        // The Collection can have the new choices already, though the page has no new value.
        const added = "added" in outcome ? addedText(outcome.added) : "";
        unable(`${refusalReason(outcome, name, typed, pathOf)}${added}`);
        return false;
      }
      if (value !== null) {
        deps.print(
          success(
            `Set \`${oneLine(name)}\` to ${savedText(value)} in \`${inputPath}\`.${addedText(outcome.added)}`,
          ),
        );
      } else if (outcome.revision === read.revision) {
        deps.print(`\`${oneLine(name)}\` has no value in \`${inputPath}\`.`);
      } else {
        deps.print(success(`Removed \`${oneLine(name)}\` from \`${inputPath}\`.`));
      }
      return true;
    });
  } catch (error) {
    const reason = readErrorReason(error);
    if (reason === null) deps.printError(danger(readErrorMessage(error, inputPath)));
    else unable(`${reason}.`);
    return false;
  }
}

/** `nido set <path> <field> <value...>`: more than one value only for a multi choice field. */
export function runSetCommand(
  inputPath: string,
  name: string,
  values: readonly string[],
  deps: FieldsCommandDeps,
): Promise<boolean> {
  return changeField(inputPath, name, { action: "set", values }, deps);
}

/** `nido unset <path> <field>`: clears the field's value by removing its line. */
export function runUnsetCommand(
  inputPath: string,
  name: string,
  deps: FieldsCommandDeps,
): Promise<boolean> {
  return changeField(inputPath, name, { action: "unset" }, deps);
}

const terminal = (): FieldsCommandDeps => ({
  cwd: process.cwd(),
  print: (line) => console.log(line),
  printError: (line) => console.error(line),
});

export async function contentFields(path: string): Promise<void> {
  if (!(await runFieldsCommand(path, { ...terminal(), print: resultsOutput().print })))
    process.exitCode = 1;
}

export async function contentSet(path: string, name: string, values: string[]): Promise<void> {
  if (!(await runSetCommand(path, name, values, terminal()))) process.exitCode = 1;
}

export async function contentUnset(path: string, name: string): Promise<void> {
  if (!(await runUnsetCommand(path, name, terminal()))) process.exitCode = 1;
}
