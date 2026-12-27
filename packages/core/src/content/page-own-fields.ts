// A page's own fields (its `nido: fields:`): add, rename and remove a field, and change its type,
// its choices and whether it always shows or hides. Each change is one write through the careful
// frontmatter writer (`frontmatter-edit.ts`), so every other character stays. Renaming or removing
// a field renames or removes its value in the same write, since a value left alone would still
// show, as text. Renaming or deleting a choice also updates the stored value in the same write.
// Changing a type keeps the value as written: one that doesn't fit gets the field reader's issue
// until it's changed, and is never converted.

import { isPlainObject } from "../settings/settings-evaluate.js";
import { isChatsOwnField } from "./fields/chat-fields.js";
import type { Collection } from "./fields/collection.js";
import {
  choiceName,
  choiceTypes,
  FIELD_TYPES,
  isField,
  STATUS_GROUPS,
  type FieldIssue,
  type FieldShow,
  type FieldType,
  type StatusGroup,
} from "./fields/field-definitions.js";
import { Spelling, type Frontmatter } from "./fields/spelling.js";
import {
  editFrontmatter,
  type FrontmatterEdit,
  type FrontmatterEditRefusal,
  type NidoPath,
} from "./frontmatter-edit.js";
import {
  changedSince,
  collectionOf,
  fieldsOf,
  frontmatterOf,
  knowsType,
  NO_FRONTMATTER,
  type PageFieldOptions,
  type StartedFrom,
} from "./page-field-save.js";
import {
  rewritePageFile,
  type PageRewrite,
  type PageWriteFailure,
} from "./page-edit/page-file-save.js";
import type { PageSaveFile } from "./page-merge/page-save.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";

/** A choice as it's given: a status needs its group, and a color is optional. */
export type FieldChoiceInput = { name: string; group?: StatusGroup | null; color?: string | null };

export type PageFieldChange =
  | {
      kind: "add";
      name: string;
      type: FieldType;
      /** A status field given none starts with one status in each group. */
      choices?: FieldChoiceInput[];
      show?: FieldShow | null;
    }
  | { kind: "rename"; name: string; to: string }
  | { kind: "remove"; name: string }
  | { kind: "type"; name: string; type: FieldType }
  | { kind: "choices"; name: string; choices: FieldChoiceInput[] }
  /** Rename the choice in stored values and preserve its color, group and position. */
  | { kind: "rename-choice"; name: string; choice: string; to: string }
  | { kind: "remove-choice"; name: string; choice: string }
  /** Always show, Always hide, or neither. */
  | { kind: "show"; name: string; show: FieldShow | null };

export type PageFieldChangeRequest = StartedFrom & {
  change: PageFieldChange;
  /** Save a read-only file too. It stays read-only. */
  writeAnyway?: boolean;
};

/**
 * Why a change was refused, beside the careful writer's reasons: a name that can't be a field (the
 * title, Nido's own block, or in a chat one of Chats' own fields), a blank name or one with a line
 * break, a name another field or a value already has, a field the page doesn't define itself, a
 * change other than removing its own copy of a field its Collection defines (the Collection's field
 * wins), choices sent that can't be read (one with no name or named twice, a status with no group,
 * none for a status, or a field that doesn't take choices), an attempt
 * to rename or delete a choice the field doesn't list, an invalid change such as
 * an unknown type, or an incomplete or failed read of the folder's `page.md`
 * that leaves us unsure whether the Collection defines this field.
 */
export type PageFieldChangeRefusal =
  | FrontmatterEditRefusal
  | "not-a-field"
  | "bad-name"
  | "name-taken"
  | "no-such-field"
  | "collection-field"
  | "choices"
  | "no-such-choice"
  | "bad-change"
  | "collection-unreadable";

/**
 * An entry in a field's `choices` that can't be read as a choice: its place from 0, or null when
 * the choices aren't a list, and its name or text, or null when it has none.
 */
export type UnreadableChoice = { place: number | null; text: string | null };

export type PageFieldChangeOutcome =
  /** `issues` are the field's after the change, such as a value that doesn't fit its new type. */
  | { status: "saved"; text: string; revision: string; issues: FieldIssue[] }
  | { status: "send-start-text" }
  | { status: "start-text-mismatch" }
  /** The field's definition or value changed since the request's revision. */
  | { status: "field-changed" }
  | { status: "refused"; reason: PageFieldChangeRefusal }
  /** A choice in the file can't be read, and the change would lose it. */
  | { status: "refused"; reason: "unreadable-choice"; entry: UnreadableChoice }
  | PageWriteFailure;

/** What a new status field starts with: one in each group. */
const STARTING_STATUSES: FieldChoiceInput[] = [
  { name: "Not started", group: "to-do" },
  { name: "In progress", group: "in-progress" },
  { name: "Done", group: "done" },
];

/** The choices as they're written, or null when they can't be read for a field of `type`. */
function writtenChoices(
  type: FieldType,
  choices: readonly FieldChoiceInput[],
): Record<string, unknown>[] | null {
  if (!choiceTypes.has(type)) return null;
  if (type === "status" && choices.length === 0) return null;
  const names = new Set<string>();
  const written: Record<string, unknown>[] = [];
  for (const choice of choices) {
    const name = choiceName(choice.name);
    if (name === null || names.has(name)) return null;
    names.add(name);
    const entry: Record<string, unknown> = { name };
    if (type === "status") {
      if (!choice.group || !STATUS_GROUPS.includes(choice.group)) return null;
      entry.group = choice.group;
    }
    if (choice.color) entry.color = choice.color;
    written.push(entry);
  }
  return written;
}

/**
 * Read the choice name using its original spelling in YAML. Return null for a
 * missing or blank name.
 */
export const choiceAt = (holder: object, key: string | number, spelling: Spelling) =>
  choiceName(spelling.text(holder, key));

/**
 * Return edits in reverse order so removals leave earlier indexes intact. A null
 * destination removes every occurrence. If the new name is already present,
 * remove the old name without adding a duplicate.
 */
export function namesEdits(
  names: readonly (string | null)[],
  choice: string,
  to: string | null,
): { at: number; to: string | null }[] {
  const places = names.flatMap((name, at) => (name === choice ? [at] : []));
  const kept = to === null || names.includes(to) ? undefined : places[0];
  return places.map((at) => ({ at, to: at === kept ? to : null })).reverse();
}

/** Return the raw choices, or an empty list if the definition has no list. */
function choicesOf(definition: unknown): unknown[] {
  const written = isPlainObject(definition) ? definition.choices : undefined;
  return Array.isArray(written) ? written : [];
}

/** Keep the original positions by returning null for each entry without a readable name. */
export function writtenChoiceNames(definition: unknown, spelling: Spelling): (string | null)[] {
  return choicesOf(definition).map((choice) =>
    isPlainObject(choice) ? choiceAt(choice, "name", spelling) : null,
  );
}

/** Return the field type if Core recognizes it. */
export const typeOf = (definition: unknown): FieldType | undefined =>
  FIELD_TYPES.find((each) => isPlainObject(definition) && each === definition.type);

/**
 * Rename or remove a choice in the stored value. Remove the entire value if no
 * choices remain.
 */
export function choiceValueEdits(
  data: Record<string, unknown>,
  spelling: Spelling,
  name: string,
  type: FieldType,
  choice: string,
  to: string | null,
): FrontmatterEdit[] {
  if (!Object.hasOwn(data, name)) return [];
  const written = data[name];
  if (!Array.isArray(written)) {
    if (choiceAt(data, name, spelling) !== choice) return [];
    return [to === null ? { kind: "remove-field", name } : { kind: "set-field", name, value: to }];
  }
  if (type !== "multi-choice") return [];
  const names = written.map((_, at) => choiceAt(written, at, spelling));
  if (to === null && names.length > 0 && names.every((each) => each === choice)) {
    return [{ kind: "remove-field", name }];
  }
  return namesEdits(names, choice, to).map((edit): FrontmatterEdit =>
    edit.to === null
      ? { kind: "remove-field-item", name, at: edit.at }
      : { kind: "set-field-item", name, at: edit.at, value: edit.to },
  );
}

/** Field names must fit on one line and contain a nonblank character. */
export const goodName = (name: string) => name.trim() !== "" && !/[\r\n]/u.test(name);

/**
 * The first entry in a definition's `choices` that can't be read as a choice, or null. For a field
 * that is a status already, a choice without a group can't be read either.
 */
function unreadableChoice(
  definition: unknown,
  isStatus: boolean,
  spelling: Spelling,
): UnreadableChoice | null {
  if (!isPlainObject(definition)) return null;
  const { choices } = definition;
  if (choices === undefined || choices === null) return null;
  if (!Array.isArray(choices)) return { place: null, text: spelling.text(definition, "choices") };
  for (const [place, choice] of choices.entries()) {
    if (!isPlainObject(choice)) return { place, text: spelling.text(choices, place) };
    const text = choiceName(spelling.text(choice, "name"));
    const grouped = !isStatus || STATUS_GROUPS.some((group) => group === choice.group);
    if (text === null || !grouped) return { place, text };
  }
  return null;
}

type Planned =
  | { edits: FrontmatterEdit[]; names: string[] }
  | { refused: PageFieldChangeRefusal }
  | { unreadable: UnreadableChoice };

const isFieldType = (value: unknown) => FIELD_TYPES.some((type) => type === value);
const isShow = (value: unknown) => value === null || value === "always" || value === "never";
const isText = (value: unknown) =>
  value === undefined || value === null || typeof value === "string";

/** Whether `choices`, sent as data, are choices in the shape a change takes. */
const areChoices = (choices: unknown) =>
  Array.isArray(choices) &&
  choices.every(
    (choice: unknown) =>
      isPlainObject(choice) &&
      typeof choice.name === "string" &&
      isText(choice.group) &&
      isText(choice.color),
  );

/** Whether `change`, which may come as data from outside Core, is a change in its shape. */
export function isFieldChange(change: unknown): boolean {
  if (!isPlainObject(change) || typeof change.name !== "string") return false;
  switch (change.kind) {
    case "add":
      return (
        isFieldType(change.type) &&
        (change.show === undefined || isShow(change.show)) &&
        (change.choices === undefined || areChoices(change.choices))
      );
    case "rename":
      return typeof change.to === "string";
    case "remove":
      return true;
    case "type":
      return isFieldType(change.type);
    case "choices":
      return areChoices(change.choices);
    case "rename-choice":
      return typeof change.choice === "string" && typeof change.to === "string";
    case "remove-choice":
      return typeof change.choice === "string";
    case "show":
      return change.show !== undefined && isShow(change.show);
    default:
      return false;
  }
}

/**
 * Plan edits to the definition, using `at` to get its path. For a new field, `definition` is
 * undefined. The caller handles renaming or removing the stored value.
 */
export function definitionEdits(
  definition: unknown,
  at: (field: string, ...rest: (string | number)[]) => NidoPath,
  change: PageFieldChange,
  spelling: Spelling,
):
  | { edits: FrontmatterEdit[] }
  | { refused: "choices" | "bad-name" | "name-taken" | "no-such-choice" }
  | { unreadable: UnreadableChoice } {
  const { name } = change;
  switch (change.kind) {
    case "add": {
      const added: Record<string, unknown> = { type: change.type };
      if (choiceTypes.has(change.type)) {
        const given = change.choices ?? [];
        const starting = change.type === "status" && given.length === 0 ? STARTING_STATUSES : given;
        const choices = writtenChoices(change.type, starting);
        if (choices === null) return { refused: "choices" };
        if (choices.length > 0) added.choices = choices;
      } else if (change.choices?.length) {
        return { refused: "choices" };
      }
      if (change.show) added.show = change.show;
      return { edits: [{ kind: "set-nido", path: at(name), value: added }] };
    }
    case "rename":
      return { edits: [{ kind: "rename-nido", path: at(name), to: change.to }] };
    case "remove":
      return { edits: [{ kind: "remove-nido", path: at(name) }] };
    case "type": {
      const edits: FrontmatterEdit[] = [
        { kind: "set-nido", path: at(name, "type"), value: change.type },
      ];
      if (change.type === "status") {
        const entry = unreadableChoice(definition, false, spelling);
        if (entry) return { unreadable: entry };
        const choices = choicesOf(definition);
        if (choices.length === 0) {
          const starting = writtenChoices("status", STARTING_STATUSES);
          edits.push({ kind: "set-nido", path: at(name, "choices"), value: starting });
        }
        // A status needs a group: a choice without one goes in the first, To do. The choices are
        // edited in place, so what else is written in them stays.
        const paths: NidoPath[] = [];
        for (const [place, choice] of choices.entries()) {
          const group = isPlainObject(choice) ? (choice.group ?? null) : null;
          if (group === null) {
            paths.push(at(name, "choices", place, "group"));
          } else if (!STATUS_GROUPS.some((each) => each === group)) {
            const text = isPlainObject(choice) ? spelling.text(choice, "name") : null;
            return { unreadable: { place, text } };
          }
        }
        edits.push({ kind: "set-nido-each", paths, value: STATUS_GROUPS[0] });
      }
      return { edits };
    }
    case "choices": {
      const type = typeOf(definition);
      const choices = type ? writtenChoices(type, change.choices) : null;
      if (choices === null) return { refused: "choices" };
      // The list is replaced, so a choice there that can't be read would be lost.
      const entry = unreadableChoice(definition, type === "status", spelling);
      if (entry) return { unreadable: entry };
      const edit: FrontmatterEdit =
        choices.length > 0
          ? { kind: "set-nido", path: at(name, "choices"), value: choices }
          : { kind: "remove-nido", path: at(name, "choices") };
      return { edits: [edit] };
    }
    case "rename-choice":
    case "remove-choice": {
      const type = typeOf(definition);
      if (!type || !choiceTypes.has(type)) return { refused: "choices" };
      const { choice } = change;
      const names = writtenChoiceNames(definition, spelling);
      const to = change.kind === "rename-choice" ? change.to.trim() : null;
      if (to !== null && !goodName(to)) return { refused: "bad-name" };
      if (!names.includes(choice)) return { refused: "no-such-choice" };
      if (to === choice) return { edits: [] };
      // The reader uses the first entry for each name. Update every copy so a
      // duplicate can't bring the old name back.
      const places = names.flatMap((name, place) => (name === choice ? [place] : [])).reverse();
      if (to !== null) {
        if (names.includes(to)) return { refused: "name-taken" };
        const edits = places.map((place): FrontmatterEdit => ({
          kind: "set-nido",
          path: at(name, "choices", place, "name"),
          value: to,
        }));
        return { edits };
      }
      // At least one status with a name and a valid group must remain.
      const isLeft = (each: unknown, place: number) =>
        isPlainObject(each) &&
        names[place] !== null &&
        names[place] !== choice &&
        STATUS_GROUPS.some((group) => group === each.group);
      if (type === "status" && !choicesOf(definition).some(isLeft)) return { refused: "choices" };
      if (places.length === names.length) {
        return { edits: [{ kind: "remove-nido", path: at(name, "choices") }] };
      }
      const edits = places.map((place): FrontmatterEdit => ({
        kind: "remove-nido",
        path: at(name, "choices", place),
      }));
      return { edits };
    }
    case "show":
      return {
        edits: [
          change.show === null
            ? { kind: "remove-nido", path: at(name, "show") }
            : { kind: "set-nido", path: at(name, "show"), value: change.show },
        ],
      };
  }
}

/** The edits a change makes to a page with this frontmatter. */
function plan(page: Frontmatter, change: PageFieldChange, collection: Collection | null): Planned {
  const { name } = change;
  const data = isPlainObject(page.data) ? page.data : {};
  // Only Chats can write built-in chat fields.
  const canBeField = (field: string) => isField(field) && !isChatsOwnField(data, field);
  if (!canBeField(name)) return { refused: "not-a-field" };
  const nido = isPlainObject(data.nido) ? data.nido : {};
  const own = isPlainObject(nido.fields) ? nido.fields : {};
  const definition = Object.hasOwn(own, name) ? own[name] : undefined;
  const definedElsewhere = (field: string) =>
    Object.hasOwn(own, field) || (collection?.fields.some((each) => each.name === field) ?? false);
  const at = (field: string, ...rest: (string | number)[]) => ["fields", field, ...rest];
  const spelling = new Spelling(page);
  const withDefinition = (names: string[], values: FrontmatterEdit[] = []): Planned => {
    const made = definitionEdits(definition, at, change, spelling);
    return "edits" in made ? { edits: [...made.edits, ...values], names } : made;
  };

  if (change.kind === "add") {
    if (!goodName(name)) return { refused: "bad-name" };
    if (definedElsewhere(name)) return { refused: "name-taken" };
    return withDefinition([name]);
  }

  if (definition === undefined) return { refused: "no-such-field" };
  if (collection?.fields.some((each) => each.name === name)) {
    // The Collection definition takes precedence, so removing the local copy keeps the value.
    if (change.kind !== "remove") return { refused: "collection-field" };
    return withDefinition([name]);
  }
  switch (change.kind) {
    case "rename": {
      const { to } = change;
      if (!canBeField(to)) return { refused: "not-a-field" };
      if (!goodName(to)) return { refused: "bad-name" };
      if (to === name) return { edits: [], names: [name] };
      if (definedElsewhere(to) || Object.hasOwn(data, to)) return { refused: "name-taken" };
      const value: FrontmatterEdit[] = Object.hasOwn(data, name)
        ? [{ kind: "rename-field", name, to }]
        : [];
      return withDefinition([name, to], value);
    }
    case "remove":
      return withDefinition([name], [{ kind: "remove-field", name }]);
    case "rename-choice":
    case "remove-choice": {
      const type = typeOf(definition);
      const to = change.kind === "rename-choice" ? change.to.trim() : null;
      return withDefinition(
        [name],
        type && to !== change.choice
          ? choiceValueEdits(data, spelling, name, type, change.choice, to)
          : [],
      );
    }
    default:
      return withDefinition([name]);
  }
}

type Changed = { text: string; issues: FieldIssue[] };

/** The text to write for a change, from the file as it is now. */
export function changePageFieldText(
  file: PageSaveFile,
  request: PageFieldChangeRequest,
  collection: Collection | null,
): PageRewrite<Changed, PageFieldChangeOutcome> {
  const answer = (outcome: PageFieldChangeOutcome) => ({ answer: outcome });
  if (!isFieldChange(request.change)) return answer({ status: "refused", reason: "bad-change" });
  // Without frontmatter that can be read, the writer refuses.
  const planned = plan(frontmatterOf(file.text) ?? NO_FRONTMATTER, request.change, collection);
  if ("refused" in planned) return answer({ status: "refused", reason: planned.refused });
  if ("unreadable" in planned) {
    return answer({ status: "refused", reason: "unreadable-choice", entry: planned.unreadable });
  }
  const paths = planned.names.flatMap((name) => [[name], ["nido", "fields", name]]);
  const changed = changedSince(file, request, paths);
  if (changed) return answer(changed);
  let text = file.text;
  for (const edit of planned.edits) {
    const made = editFrontmatter(text, edit);
    if (!made.ok) return answer({ status: "refused", reason: made.reason });
    text = made.text;
  }
  const names = new Set(planned.names);
  const issues = fieldsOf(text, collection).issues.filter(
    (issue) => issue.name !== null && names.has(issue.name),
  );
  return { write: text, saved: { text, issues } };
}

/** Changes one of the page's own fields at `path`, in one write. */
export async function changePageField(
  nestRoot: string,
  path: string,
  request: PageFieldChangeRequest,
  options: PageFieldOptions = {},
): Promise<PageFieldChangeOutcome> {
  const fs = options.fs ?? nodeFileSystem;
  const result = await rewritePageFile(
    nestRoot,
    path,
    request.writeAnyway ?? false,
    options,
    async (file, pagePath): Promise<PageRewrite<Changed, PageFieldChangeOutcome>> => {
      const found = await collectionOf(nestRoot, pagePath, fs);
      const { change } = request;
      if (found === "unreadable" || (isFieldChange(change) && !knowsType(found, change.name))) {
        return { answer: { status: "refused", reason: "collection-unreadable" } };
      }
      return changePageFieldText(file, request, found.collection);
    },
  );
  if ("saved" in result) return { status: "saved", ...result.saved, revision: result.revision };
  if ("answer" in result) return result.answer;
  return result;
}
