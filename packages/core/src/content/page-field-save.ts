// Reads a page's fields by its path, and sets or clears one field's value through the careful
// frontmatter writer (`frontmatter-edit.ts`). A page's field types come from the Collection its
// folder is, else from its own `nido:` block. A file that changed since it was read is checked as a
// page save checks it (`page-save.ts`): the save asks for the text it was read as, and goes ahead
// when the field itself still reads the same.

import { isDeepStrictEqual } from "node:util";
import { basename, posix, resolve } from "node:path";
import { fileErrorCode } from "../filesystem/file-errors.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { isReadOnlyMode, leadingBom } from "../filesystem/replace-file.js";
import { isPlainObject } from "../settings/settings-evaluate.js";
import { parseFrontmatter } from "../utils/frontmatter.js";
import { isChatsOwnField } from "./fields/chat-fields.js";
import { readCollectionAndCut, type Collection } from "./fields/collection.js";
import {
  fieldIssue,
  isCalendarDate,
  isDateTime,
  isField,
  type FieldIssue,
  type FieldType,
} from "./fields/field-definitions.js";
import { readPageFields, type FieldValue, type PageField } from "./fields/page-fields.js";
import type { Frontmatter } from "./fields/spelling.js";
import {
  editFrontmatter,
  type FrontmatterEdit,
  type FrontmatterEditResult,
  type FrontmatterEditRefusal,
  type FrontmatterValue,
} from "./frontmatter-edit.js";
import { resolveSafeContentMutationTarget } from "./mutation-safety.js";
import { pageFilePath } from "./page-document.js";
import { savedTitle, titleFromName } from "./page-title.js";
import {
  rewritePageFile,
  type PageFileSaveOptions,
  type PageFileSystem,
  type PageRewrite,
  type PageWriteFailure,
} from "./page-edit/page-file-save.js";
import { textRevision } from "./page-edit/text-revision.js";
import type { PageSaveFile } from "./page-merge/page-save.js";
import { ContentReadError, decodeText } from "./read.js";

export type PageFieldsAt = {
  /** The file's revision, as the page document gives it. */
  revision: string;
  fields: PageField[];
  /**
   * The Collection the page is an item of, or null: its folder, its title, and the names of the
   * fields it defines. The page itself defines the others, or they have no type.
   */
  collection: { path: string; title: string; fields: string[] } | null;
  issues: FieldIssue[];
};

export type PageFieldSaveRequest = {
  /** The revision the value was changed against. */
  revision: string;
  /** The file's text at that revision, sent once Core asks for it. */
  startText?: string;
  /** Whether the file started with a BOM at that revision. */
  startBom?: boolean;
  name: string;
  /** The new value. No value, empty text and an empty list clear it, since an empty field isn't written. */
  value: FrontmatterValue | null;
  /** Save a read-only file too. It stays read-only. */
  writeAnyway?: boolean;
};

export type PageFieldSaveOutcome =
  /**
   * `text` is the file's new text, without a BOM. `added` are the choices the value had that its
   * field didn't list, now added to the field.
   */
  | { status: "saved"; text: string; revision: string; added: string[] }
  /**
   * The file changed since the request's revision: send the same save again with the start text.
   * `added` are choices this save added to the Collection's field before it saw the change.
   */
  | { status: "send-start-text"; added: string[] }
  /** The start text sent doesn't give the start revision. */
  | { status: "start-text-mismatch" }
  /**
   * The field's own value changed since the request's revision. `added` are choices this save added
   * to the Collection's field before it saw the change.
   */
  | { status: "field-changed"; added: string[] }
  /**
   * Nothing is written: the careful writer's reason, a name that isn't a field (the title, Nido's
   * own block, or one of Chats' own fields on a chat), a value that doesn't fit the field's type,
   * a field whose type we can't check because we couldn't read all the
   * field definitions in the folder's `page.md`, or a new choice that would
   * keep us from reading them all.
   */
  | {
      status: "refused";
      reason: FrontmatterEditRefusal | "not-a-field" | "doesnt-fit" | "collection-unreadable";
    }
  /**
   * Nothing is written: files the save writes are read-only, the page's and, for a choice its
   * Collection's field doesn't list, the Collection's page. The same save with `writeAnyway`
   * writes them, and they stay read-only.
   */
  | { status: "read-only"; paths: string[] }
  | Exclude<PageWriteFailure, { status: "read-only" }>;

export type PageFieldOptions = Pick<PageFileSaveOptions, "platform" | "fs">;

/** The Nest path of the folder a page is an item of: a page folder's parent, or a file's folder. */
function itemFolder(pagePath: string): string | null {
  if (pagePath === "page.md") return null;
  const folder = posix.dirname(pagePath);
  return posix.basename(pagePath) === "page.md" ? posix.dirname(folder) : folder;
}

/**
 * The folder's Collection, if any, and whether the read limit left out any fields. `at` is the
 * folder and its page's title, null without a page there.
 */
type FolderCollection = ReturnType<typeof readCollectionAndCut> & {
  at: { path: string; title: string } | null;
};

const NO_COLLECTION: FolderCollection = { collection: null, cut: false, at: null };

/**
 * Look for the Collection that has the page at `pagePath` as an item. For a page folder's
 * `page.md`, that's the folder above the page folder. Return "unreadable" if we can't decode
 * that folder's `page.md` as text or parse its frontmatter.
 */
export async function collectionOf(
  nestRoot: string,
  pagePath: string,
  fs: PageFileSystem,
): Promise<FolderCollection | "unreadable"> {
  const folder = itemFolder(pagePath);
  if (folder === null) return NO_COLLECTION;
  let bytes: Uint8Array;
  try {
    const target = await resolveSafeContentMutationTarget(
      fs,
      nestRoot,
      posix.join(folder, "page.md"),
    );
    // Only a file is a Collection's page: a link isn't followed, as nowhere else in Core.
    if ((await fs.stat(target.absolutePath))?.kind !== "file") return NO_COLLECTION;
    bytes = await fs.readBytes(target.absolutePath);
  } catch (error) {
    const code = fileErrorCode(error);
    if (code === "ENOENT" || code === "ENOTDIR") return NO_COLLECTION;
    throw error;
  }
  const text = decodeText(bytes);
  const page = text === null ? null : frontmatterOf(text);
  if (page === null) return "unreadable";
  const name = basename(resolve(nestRoot, folder));
  const title = savedTitle(page.data, page.matter) ?? titleFromName(name);
  return { ...readCollectionAndCut(page), at: { path: folder, title } };
}

/** Can we tell whether the Collection defines this field? */
export function knowsType(
  found: FolderCollection | "unreadable",
  name: string,
): found is FolderCollection {
  return found !== "unreadable" && (!found.cut || definesField(found.collection, name));
}

const UNREADABLE = "The page's frontmatter can't be read, so its fields aren't either.";

const COLLECTION_UNREADABLE =
  "The folder's `page.md` can't be read, so its fields' types aren't known.";

const COLLECTION_CUT =
  "The folder's `page.md` repeats too much through YAML aliases, so some of its fields' types aren't known.";

export const NO_FRONTMATTER: Frontmatter = { data: {}, matter: "" };

/** The text's frontmatter as parsed, or null when it can't be read. */
export function frontmatterOf(text: string): Frontmatter | null {
  try {
    const { data, matter } = parseFrontmatter(text);
    return { data, matter };
  } catch {
    return null;
  }
}

/** What the key at `path` from the frontmatter's top is written as, or undefined when it isn't there. */
function writtenAt(text: string, path: readonly string[]): unknown {
  let value = frontmatterOf(text)?.data;
  for (const key of path) {
    if (!isPlainObject(value) || !Object.hasOwn(value, key)) return undefined;
    value = value[key];
  }
  return value;
}

/** What a change made against an older revision needs: the start text, and the same keys. */
export type StartedFrom = Pick<PageFieldSaveRequest, "revision" | "startText" | "startBom">;

/**
 * Null when a change can be made to the file as it is now: it hasn't changed since `request`'s
 * revision, or the keys at `paths` still read the same. Else what to answer, as a page save does.
 */
export function changedSince(
  file: PageSaveFile,
  request: StartedFrom,
  paths: readonly (readonly string[])[],
): { status: "send-start-text" | "start-text-mismatch" | "field-changed" } | null {
  return changedSinceBy(file, request, (text) => paths.map((path) => writtenAt(text, path)));
}

/** Use `read` to compare only the part of the file this edit depends on. */
export function changedSinceBy(
  file: PageSaveFile,
  request: StartedFrom,
  read: (text: string) => unknown,
): { status: "send-start-text" | "start-text-mismatch" | "field-changed" } | null {
  if (textRevision(file.text, file.bom) === request.revision) return null;
  const { startText } = request;
  if (startText === undefined) return { status: "send-start-text" };
  if (textRevision(startText, request.startBom ?? false) !== request.revision) {
    return { status: "start-text-mismatch" };
  }
  return isDeepStrictEqual(read(startText), read(file.text)) ? null : { status: "field-changed" };
}

/** The page's fields as `text` gives them, with its Collection's types. */
export function fieldsOf(text: string, collection: Collection | null) {
  return readPageFields(frontmatterOf(text) ?? NO_FRONTMATTER, collection);
}

/** The page's fields, with the types of the Collection its folder is. */
export async function readPageFieldsAt(
  nestRoot: string,
  path: string,
  options: PageFieldOptions = {},
): Promise<PageFieldsAt> {
  const fs = options.fs ?? nodeFileSystem;
  const pagePath = await pageFilePath(nestRoot, path);
  const { absolutePath } = await resolveSafeContentMutationTarget(fs, nestRoot, pagePath);
  const bytes = await fs.readBytes(absolutePath);
  const text = decodeText(bytes);
  if (text === null) {
    throw new ContentReadError(`Page is not UTF-8 text: "${path}"`, "it isn't valid UTF-8 text");
  }
  const found = await collectionOf(nestRoot, pagePath, fs);
  const { collection, at } = found === "unreadable" ? NO_COLLECTION : found;
  const read = fieldsOf(text, collection);
  // Frontmatter that can't be parsed reads as none: say so, rather than show the fields as empty.
  const issues = [...read.issues];
  if (found === "unreadable") issues.unshift(fieldIssue(null, COLLECTION_UNREADABLE));
  else if (found.cut) issues.unshift(fieldIssue(null, COLLECTION_CUT));
  if (frontmatterOf(text) === null) issues.unshift(fieldIssue(null, UNREADABLE));
  return {
    revision: textRevision(text, leadingBom(bytes) !== ""),
    fields: read.fields,
    collection: collection && at && { ...at, fields: collection.fields.map((field) => field.name) },
    issues,
  };
}

/** The edit a request makes: an empty value clears the field, and a multi choice takes a list. */
function editOf(request: PageFieldSaveRequest, type: FieldType | undefined): FrontmatterEdit {
  const { name, value } = request;
  if (value === null || value === "" || (Array.isArray(value) && value.length === 0)) {
    return { kind: "remove-field", name };
  }
  if (type === "multi-choice" && typeof value === "string") {
    return { kind: "set-field", name, value: [value] };
  }
  // Write dates and times without quotes. As text, some of them would get quotes.
  // A date range with only a start is one of them too.
  if (typeof value === "string") {
    const day = (type === "date" || type === "date-range") && isCalendarDate(value);
    const time = (type === "date-time" || type === "date-range") && isDateTime(value);
    if (day || time) return { kind: "set-field", name, value: { date: value } };
  }
  return { kind: "set-field", name, value };
}

/** The text to write for a request, from the file as it is now. */
export function savePageFieldText(
  file: PageSaveFile,
  request: PageFieldSaveRequest,
  collection: Collection | null,
): FieldRewrite {
  const answer = (outcome: PageFieldSaveOutcome) => ({ answer: outcome });
  const { name } = request;
  if (!isField(name) || isChatsOwnField(frontmatterOf(file.text)?.data, name)) {
    return answer({ status: "refused", reason: "not-a-field" });
  }
  const changed = changedSince(file, request, [[name]]);
  if (changed?.status === "start-text-mismatch") return answer({ status: changed.status });
  if (changed) return answer({ status: changed.status, added: [] });
  // The field's type, from its Collection or the page's own definitions.
  const type = fieldsOf(file.text, collection).fields.find((each) => each.name === name)?.definition
    ?.type;
  const made = editFrontmatter(file.text, editOf(request, type));
  if (!made.ok) return answer({ status: "refused", reason: made.reason });
  // A value is checked as it reads back, by the field reader.
  const field = fieldsOf(made.text, collection).fields.find((each) => each.name === name);
  if (field?.definition && field.value.kind === "written") {
    return answer({ status: "refused", reason: "doesnt-fit" });
  }
  // A choice the page's own field doesn't list is added to it, in the same write.
  const added = field && !definesField(collection, name) ? unlisted(field) : [];
  if (added.length === 0) return { write: made.text, saved: { text: made.text, added } };
  const listed = withChoices(made.text, ["fields", name], added);
  if (!listed.ok) return answer({ status: "refused", reason: listed.reason });
  return { write: listed.text, saved: { text: listed.text, added } };
}

const definesField = (collection: Collection | null, name: string) =>
  collection?.fields.some((field) => field.name === name) ?? false;

/** The choices a value has: one for a single choice or status, each for a multi choice. */
function choicesOf(value: FieldValue): string[] {
  if (value.kind === "choice") return [value.choice];
  return value.kind === "choices" ? value.choices : [];
}

/** The choices the field's value has that its definition doesn't list. */
function unlisted(field: PageField): string[] {
  const listed = field.definition?.choices.map((choice) => choice.name) ?? [];
  return choicesOf(field.value).filter((choice) => !listed.includes(choice));
}

/** The value at `path` under the frontmatter's `nido:`, or undefined. */
function nidoAt(data: unknown, path: readonly string[]): unknown {
  let value: unknown = isPlainObject(data) ? data.nido : undefined;
  for (const key of path) value = isPlainObject(value) ? value[key] : undefined;
  return value;
}

/**
 * `text` with `added` after the choices of the field definition at `path` under `nido:`, each as
 * one more item of its list, so the other choices' lines and comments stay; a status's in To do, as
 * a new status starts there.
 */
function withChoices(text: string, path: string[], added: string[]): FrontmatterEditResult {
  const definition = nidoAt(frontmatterOf(text)?.data, path);
  const status = isPlainObject(definition) && definition.type === "status";
  let made: FrontmatterEditResult = { ok: true, text };
  for (const name of added) {
    if (!made.ok) break;
    const value = status ? { name, group: "to-do" } : { name };
    made = editFrontmatter(made.text, { kind: "add-nido-item", path: [...path, "choices"], value });
  }
  return made;
}

/**
 * Adds `added` to the choices of the field `name` of the Collection whose page folder is `folder`:
 * the outcome when it couldn't, or null once they're listed.
 */
async function addCollectionChoices(
  nestRoot: string,
  folder: string,
  name: string,
  added: string[],
  writeAnyway: boolean,
  options: PageFieldOptions,
): Promise<PageFieldSaveOutcome | PageWriteFailure | null> {
  const path = ["collection", "fields", name];
  const result = await rewritePageFile(
    nestRoot,
    folder,
    writeAnyway,
    options,
    (file): PageRewrite<null, PageFieldSaveOutcome | null> => {
      const before = readCollectionAndCut(frontmatterOf(file.text) ?? NO_FRONTMATTER);
      const listed = before.collection?.fields
        .find((field) => field.name === name)
        ?.choices.map((choice) => choice.name);
      const missing = added.filter((choice) => !listed?.includes(choice));
      if (missing.length === 0) return { answer: null };
      const made = withChoices(file.text, path, missing);
      if (!made.ok) return { answer: { status: "refused", reason: made.reason } };
      // Don't add a choice that makes Core stop before a field it reads now.
      const after = readCollectionAndCut(frontmatterOf(made.text) ?? NO_FRONTMATTER);
      const losesField =
        (after.cut && !before.cut) ||
        before.collection?.fields.some((field) => !definesField(after.collection, field.name));
      if (losesField) return { answer: UNREADABLE_COLLECTION };
      return { write: made.text, saved: null };
    },
  );
  if ("answer" in result) return result.answer;
  return "saved" in result ? null : result;
}

/** Whether the file at the Nest path `path` is marked read-only. */
async function isReadOnlyAt(nestRoot: string, path: string, fs: PageFileSystem) {
  const { absolutePath } = await resolveSafeContentMutationTarget(fs, nestRoot, path);
  return isReadOnlyMode((await fs.describe(absolutePath))?.mode);
}

const UNREADABLE_COLLECTION: PageFieldSaveOutcome = {
  status: "refused",
  reason: "collection-unreadable",
};

type FieldRewrite = PageRewrite<{ text: string; added: string[] }, PageFieldSaveOutcome>;

/** `rewrite` with the choices this save added to the Collection named in its answer. */
function withAdded(rewrite: FieldRewrite, choices: string[]): FieldRewrite {
  if (choices.length === 0) return rewrite;
  if ("write" in rewrite) {
    const added = [...new Set([...choices, ...rewrite.saved.added])];
    return { write: rewrite.write, saved: { ...rewrite.saved, added } };
  }
  const { answer } = rewrite;
  if (answer.status !== "send-start-text" && answer.status !== "field-changed") return rewrite;
  return { answer: { ...answer, added: [...choices] } };
}

/**
 * Whether the page at `pagePath` still holds the text that was read as `file`. False when it's
 * gone or a folder now: the write that follows finds that out, and the save looks for it again.
 */
async function isUnchanged(
  nestRoot: string,
  pagePath: string,
  file: PageSaveFile,
  fs: PageFileSystem,
) {
  const { absolutePath } = await resolveSafeContentMutationTarget(fs, nestRoot, pagePath);
  const bytes = await fs.readBytes(absolutePath).catch((error: unknown) => {
    if (["ENOENT", "ENOTDIR", "EISDIR"].includes(fileErrorCode(error) ?? "")) return null;
    throw error;
  });
  if (bytes === null) return false;
  return decodeText(bytes) === file.text && (leadingBom(bytes) !== "") === file.bom;
}

/** Sets or clears one field's value in the page at `path`, keeping every other character. */
export async function savePageField(
  nestRoot: string,
  path: string,
  request: PageFieldSaveRequest,
  options: PageFieldOptions = {},
): Promise<PageFieldSaveOutcome> {
  const fs = options.fs ?? nodeFileSystem;
  const writeAnyway = request.writeAnyway ?? false;
  let written = path;
  // Added to the Collection by this save, also when it tries again after the page changed.
  const addedChoices: string[] = [];
  const result = await rewritePageFile(
    nestRoot,
    path,
    writeAnyway,
    options,
    async (file, pagePath): Promise<FieldRewrite> => {
      written = pagePath;
      const found = await collectionOf(nestRoot, pagePath, fs);
      if (!knowsType(found, request.name)) return { answer: UNREADABLE_COLLECTION };
      const { collection } = found;
      const planned = withAdded(savePageFieldText(file, request, collection), addedChoices);
      if (!("write" in planned)) return planned;
      // A choice the Collection's field doesn't list is added to it first, once the value is
      // known to save and each file it writes can be written.
      const field = fieldsOf(planned.write, collection).fields.find(
        (each) => each.name === request.name,
      );
      const added = field && definesField(collection, request.name) ? unlisted(field) : [];
      const collectionPage = posix.join(itemFolder(pagePath) ?? ".", "page.md");
      if (!writeAnyway) {
        const paths = [pagePath, ...(added.length > 0 ? [collectionPage] : [])];
        const readOnly: string[] = [];
        for (const each of paths) if (await isReadOnlyAt(nestRoot, each, fs)) readOnly.push(each);
        if (readOnly.length > 0) return { answer: { status: "read-only", paths: readOnly } };
      }
      // When the page changed since it was read, the write finds that out and tries again.
      if (added.length === 0 || !(await isUnchanged(nestRoot, pagePath, file, fs))) return planned;
      const failed = await addCollectionChoices(
        nestRoot,
        posix.dirname(collectionPage),
        request.name,
        added,
        writeAnyway,
        options,
      );
      if (failed?.status === "read-only") {
        return { answer: { status: "read-only", paths: [collectionPage] } };
      }
      if (failed !== null) return { answer: failed };
      addedChoices.push(...added);
      const now = await collectionOf(nestRoot, pagePath, fs);
      if (!knowsType(now, request.name)) return { answer: UNREADABLE_COLLECTION };
      return withAdded(savePageFieldText(file, request, now.collection), addedChoices);
    },
  );
  if ("saved" in result) return { status: "saved", ...result.saved, revision: result.revision };
  if ("answer" in result) return result.answer;
  // Made read-only since it was checked.
  if (result.status === "read-only") return { status: "read-only", paths: [written] };
  return result;
}
