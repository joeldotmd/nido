// A page's values are plain fields at the top of its frontmatter, each under its own name, so
// other Markdown apps can read them:
//
//   title: Fix login
//   status: In progress
//   tags: [login, web]
//   due: 2027-01-15
//
// A field's type comes from the page's Collection, else from the page's own `nido.fields`. Nido
// never guesses one: a field with neither shows as written. A value that doesn't fit its type
// shows as written too, with an issue, and is never rewritten. A choice that isn't listed yet, such
// as a tag typed in another app, still reads as a choice, with an issue. A value keeps its spelling
// in the file: `code: 007` reads "007".

import { isPlainObject } from "../../settings/settings-evaluate.js";
import { isChatsOwnField } from "./chat-fields.js";
import type { Collection } from "./collection.js";
import { schemeLinkTarget } from "../link-schemes.js";
import {
  allOf,
  choiceName,
  fieldIssue,
  isCalendarDate,
  isDateTime,
  isEmail,
  isField,
  isPhone,
  nidoBlock,
  readDateRange,
  readFieldDefinitions,
  UNKNOWN_SCHEMA,
  type FieldDefinition,
  type FieldIssue,
} from "./field-definitions.js";
import { ReadLimit } from "./read-limit.js";
import { Spelling, type Frontmatter } from "./spelling.js";

export type FieldValue =
  | { kind: "empty" }
  | { kind: "text"; text: string }
  | { kind: "number"; number: number }
  | { kind: "checkbox"; checked: boolean }
  | { kind: "date"; date: string }
  /** As written, such as `2027-01-15T14:30`. */
  | { kind: "date-time"; dateTime: string }
  /**
   * Keep both ends as written. The end can be null.
   * If present, it includes a time only when the start does.
   */
  | { kind: "date-range"; start: string; end: string | null }
  /** A single choice field's choice, or a status. */
  | { kind: "choice"; choice: string }
  | { kind: "choices"; choices: string[] }
  | { kind: "url"; url: string }
  | { kind: "email"; email: string }
  | { kind: "phone"; phone: string }
  /** A value with no type, or one that doesn't fit its type, as the YAML reads it. */
  | { kind: "written"; written: unknown };

export interface PageField {
  name: string;
  /** Null for a field with no type from the Collection or the page. */
  definition: FieldDefinition | null;
  value: FieldValue;
}

const isEmpty = (value: unknown) =>
  value === undefined ||
  value === null ||
  value === "" ||
  (Array.isArray(value) && value.length === 0);

/** A field's value, and the issue's message when it doesn't fit or its choice isn't listed. */
interface Reading {
  value: FieldValue;
  issue: string | null;
}

/**
 * A list's choices, each once, or null when an item can't be one. Aliases give the same list to
 * many fields, so each is read once.
 */
class ChoiceLists {
  private readonly read = new Map<unknown[], string[] | null>();

  constructor(private readonly spelling: Spelling) {}

  choices(list: unknown[]): string[] | null {
    let choices = this.read.get(list);
    if (choices === undefined) {
      choices = this.choicesOf(list);
      this.read.set(list, choices);
    }
    return choices;
  }

  private choicesOf(list: unknown[]): string[] | null {
    const choices = new Set<string>();
    for (const at of list.keys()) {
      const choice = choiceName(this.spelling.text(list, at));
      if (choice === null) return null;
      choices.add(choice);
    }
    return [...choices];
  }
}

/**
 * The value of `field` in `data`, read as its type. `checks` counts the choices looked for in
 * their field's own; once it's reached, a multi choice value reads the same but has no issue.
 */
function readValue(
  field: FieldDefinition,
  data: Record<string, unknown>,
  spelling: Spelling,
  lists: ChoiceLists,
  checks: ReadLimit,
): Reading {
  const written = data[field.name];
  const text = spelling.text(data, field.name);
  const name = `\`${field.name}\``;
  const fits = (value: FieldValue): Reading => ({ value, issue: null });
  const doesNotFit = (issue: string): Reading => ({ value: { kind: "written", written }, issue });
  const listed = (choice: string) => field.choices.some((known) => known.name === choice);
  const kind = field.type === "status" ? "statuses" : "choices";
  switch (field.type) {
    case "text":
      return text === null ? doesNotFit(`${name} isn't text.`) : fits({ kind: "text", text });
    case "number":
      return typeof written === "number" && Number.isFinite(written)
        ? fits({ kind: "number", number: written })
        : doesNotFit(`${name} isn't a number.`);
    case "checkbox":
      return typeof written === "boolean"
        ? fits({ kind: "checkbox", checked: written })
        : doesNotFit(`${name} isn't \`true\` or \`false\`.`);
    case "date":
      return isCalendarDate(written)
        ? fits({ kind: "date", date: written })
        : doesNotFit(`${name} isn't a date, such as 2027-01-15.`);
    case "date-time":
      return isDateTime(written)
        ? fits({ kind: "date-time", dateTime: written })
        : doesNotFit(`${name} isn't a date and time, such as 2027-01-15T14:30.`);
    case "date-range": {
      const range = readDateRange(written);
      if (range === "ends-first") return doesNotFit(`${name} ends before it starts.`);
      return range === null
        ? doesNotFit(`${name} isn't a date range, such as 2027-01-15/2027-01-20.`)
        : fits({ kind: "date-range", ...range });
    }
    case "email":
      return isEmail(written)
        ? fits({ kind: "email", email: written })
        : doesNotFit(`${name} isn't an email address, such as name@example.com.`);
    case "phone":
      // Preserve the plus sign in `+15550100` and the leading zero in `0555010`.
      return text !== null && isPhone(text)
        ? fits({ kind: "phone", phone: text })
        : doesNotFit(`${name} isn't a phone number, such as +1 555 0100.`);
    case "url":
      // Only a link that leaves Nido safely: not `javascript:`, a local file or an Office app.
      return typeof written === "string" &&
        URL.canParse(written) &&
        schemeLinkTarget(written)?.kind === "external"
        ? fits({ kind: "url", url: written })
        : doesNotFit(`${name} isn't a web address or another link.`);
    case "single-choice":
    case "status": {
      const read = choiceName(text);
      if (read === null) {
        const first = field.choices[0];
        return doesNotFit(`${name} isn't one choice${first ? `, such as ${first.name}` : ""}.`);
      }
      // A choice typed in another app, which isn't listed yet, still reads as one.
      return {
        value: { kind: "choice", choice: read },
        issue: listed(read) ? null : `${name} has ${read}, which isn't one of its ${kind} yet.`,
      };
    }
    case "multi-choice": {
      // One value alone is a list of one, as other Markdown apps read it.
      const alone = choiceName(text);
      const choices = Array.isArray(written)
        ? lists.choices(written)
        : alone === null
          ? null
          : [alone];
      if (choices === null) return doesNotFit(`${name} has an item that isn't a word.`);
      const value: FieldValue = { kind: "choices", choices };
      const known = new Set(field.choices.map((choice) => choice.name));
      const unlisted: string[] = [];
      for (const choice of choices) {
        if (!checks.take(choice)) return { value, issue: null };
        if (!known.has(choice)) unlisted.push(choice);
      }
      return {
        value,
        issue:
          unlisted.length === 0
            ? null
            : `${name} has ${allOf(unlisted)}, which ${unlisted.length === 1 ? "isn't one of" : "aren't among"} its choices yet.`,
      };
    }
  }
}

/**
 * A page's fields from its parsed frontmatter, `page.data` and its text `page.matter`: first those
 * its Collection defines, in their order, then its own, then the rest, as they're written. A field
 * defined but not set on the page is empty. `collection` is the page's Collection, or null for a
 * page in none.
 */
export function readPageFields(
  page: Frontmatter,
  collection: Collection | null,
): { fields: PageField[]; issues: FieldIssue[] } {
  const { data } = page;
  if (!isPlainObject(data)) return { fields: [], issues: [] };
  const spelling = new Spelling(page);
  const nido = nidoBlock(data);
  const limit = new ReadLimit(page);
  const checks = new ReadLimit(page);
  const lists = new ChoiceLists(spelling);
  let issues: FieldIssue[] = [];
  let own: FieldDefinition[] = [];
  if (nido !== null && Object.hasOwn(nido.block, "fields")) {
    if (nido.known) {
      const read = readFieldDefinitions(nido.block.fields, "page", spelling, limit);
      own = read.fields;
      issues = read.issues;
    } else {
      issues.push(fieldIssue(null, UNKNOWN_SCHEMA));
    }
  }
  // An item shares its Collection's fields, so the Collection's type wins.
  const definitions = new Map<string, FieldDefinition>();
  for (const field of [...(collection?.fields ?? []), ...own]) {
    if (!definitions.has(field.name)) definitions.set(field.name, field);
  }
  // A chat's own fields are Chats', not the person's.
  const names = [...new Set([...definitions.keys(), ...Object.keys(data).filter(isField)])].filter(
    (name) => !isChatsOwnField(data, name),
  );
  const fields = names.map((name): PageField => {
    const definition = definitions.get(name) ?? null;
    const written = Object.hasOwn(data, name) ? data[name] : undefined;
    if (isEmpty(written)) return { name, definition, value: { kind: "empty" } };
    if (definition === null) return { name, definition, value: { kind: "written", written } };
    const { value, issue } = readValue(definition, data, spelling, lists, checks);
    if (issue !== null) issues.push(fieldIssue(name, issue));
    return { name, definition, value };
  });
  return { fields, issues: limit.listed(issues, "fields", checks.reached) };
}
