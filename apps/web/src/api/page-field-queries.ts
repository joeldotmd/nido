import type {
  FieldChoice,
  FieldDefinition,
  FieldIssue,
  FieldType,
  FieldValue,
  FrontmatterValue,
  PageField,
  PageFieldChange,
  PageFieldChangeOutcome,
  PageFieldSaveOutcome,
  PageFieldsAnswer,
} from "@nido/core/fields-contract";
import { isRecord } from "@nido/ui";
import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { parentPath } from "@/lib/nest-path";
import { ApiError, apiGetLabelled, apiSend } from "./api-client";
import { isString, type Guard } from "./api-guards";
import { keepReadings, nestPath, readItems } from "./content-queries";
import { seenField, type SeenPath } from "./readings";

/** Under the Nest, beside its other answers about a path, so a change to its files reads it again. */
export const pageFieldKeys = {
  fields: (nestId: string, path: string): readonly ["nest", string, "fields", string] => [
    "nest",
    nestId,
    "fields",
    path,
  ],
};

const isStringOrNull = (value: unknown) => value === null || isString(value);
const isOneOf = (values: readonly unknown[], value: unknown) => values.includes(value);

export function isArrayOf<T>(value: unknown, guard: Guard<T>): value is T[] {
  return Array.isArray(value) && value.every(guard);
}

/** Each field type, keyed so that one added to Core's must be added here. */
const FIELD_TYPES: Record<FieldType, true> = {
  text: true,
  number: true,
  checkbox: true,
  date: true,
  "single-choice": true,
  "multi-choice": true,
  status: true,
  url: true,
  "date-time": true,
  "date-range": true,
  email: true,
  phone: true,
};

export function isFieldIssue(value: unknown): value is FieldIssue {
  return (
    isRecord(value) &&
    isOneOf(["field", "view"], value.kind) &&
    isStringOrNull(value.name) &&
    isString(value.message) &&
    isOneOf([true, undefined], value.viewOpens)
  );
}

export function isFieldChoice(value: unknown): value is FieldChoice {
  return (
    isRecord(value) &&
    isString(value.name) &&
    isOneOf(["to-do", "in-progress", "done", null], value.group) &&
    isStringOrNull(value.color)
  );
}

export function isFieldDefinition(value: unknown): value is FieldDefinition {
  return (
    isRecord(value) &&
    isString(value.name) &&
    isString(value.type) &&
    Object.hasOwn(FIELD_TYPES, value.type) &&
    isArrayOf(value.choices, isFieldChoice) &&
    isOneOf(["always", "never", null], value.show)
  );
}

/** The check of each kind of value, so a kind Core adds fails the type check here until it has one. */
const FIELD_VALUES: Record<FieldValue["kind"], (value: Record<string, unknown>) => boolean> = {
  empty: () => true,
  text: (value) => isString(value.text),
  number: (value) => typeof value.number === "number",
  checkbox: (value) => typeof value.checked === "boolean",
  date: (value) => isString(value.date),
  "date-time": (value) => isString(value.dateTime),
  "date-range": (value) => isString(value.start) && isStringOrNull(value.end),
  choice: (value) => isString(value.choice),
  choices: (value) => isArrayOf(value.choices, isString),
  url: (value) => isString(value.url),
  email: (value) => isString(value.email),
  phone: (value) => isString(value.phone),
  written: (value) => "written" in value,
};

const isFieldValueKind = (kind: unknown): kind is FieldValue["kind"] =>
  isString(kind) && Object.hasOwn(FIELD_VALUES, kind);

export function isFieldValue(value: unknown): value is FieldValue {
  return isRecord(value) && isFieldValueKind(value.kind) && FIELD_VALUES[value.kind](value);
}

export function isPageField(value: unknown): value is PageField {
  return (
    isRecord(value) &&
    isString(value.name) &&
    (value.definition === null || isFieldDefinition(value.definition)) &&
    isFieldValue(value.value)
  );
}

export function isPageFieldsAnswer(value: unknown): value is PageFieldsAnswer {
  return (
    isRecord(value) &&
    isString(value.revision) &&
    isArrayOf(value.fields, isPageField) &&
    (value.collection === null ||
      (isRecord(value.collection) &&
        isString(value.collection.path) &&
        isString(value.collection.title) &&
        isArrayOf(value.collection.fields, isString))) &&
    isArrayOf(value.issues, isFieldIssue) &&
    typeof value.cut === "boolean"
  );
}

/** The answers, beside `saved`, that a save to a page's frontmatter shares with a page save. */
const ASKS = ["send-start-text", "start-text-mismatch", "field-changed"];
const WRITE_FAILURES = ["changed-again", "read-only", "not-permitted"];

export function isPageFieldSaveOutcome(value: unknown): value is PageFieldSaveOutcome {
  if (!isRecord(value)) return false;
  if (value.status === "saved") {
    return isString(value.text) && isString(value.revision) && isArrayOf(value.added, isString);
  }
  if (value.status === "send-start-text" || value.status === "field-changed") {
    return isArrayOf(value.added, isString);
  }
  if (value.status === "refused") return isString(value.reason);
  // Names the files that are read-only, the Collection's page among them when a choice is added.
  if (value.status === "read-only") return isArrayOf(value.paths, isString);
  return isOneOf([...ASKS, ...WRITE_FAILURES], value.status);
}

/** A refused change: its reason, and for a choice in the file that can't be read, which one. */
export function isRefusal(value: Record<string, unknown>): boolean {
  if (value.reason !== "unreadable-choice") return isString(value.reason);
  const { entry } = value;
  return (
    isRecord(entry) &&
    (entry.place === null || typeof entry.place === "number") &&
    isStringOrNull(entry.text)
  );
}

export function isPageFieldChangeOutcome(value: unknown): value is PageFieldChangeOutcome {
  if (!isRecord(value)) return false;
  if (value.status === "saved") {
    return (
      isString(value.text) && isString(value.revision) && isArrayOf(value.issues, isFieldIssue)
    );
  }
  if (value.status === "refused") return isRefusal(value);
  return isOneOf([...ASKS, ...WRITE_FAILURES], value.status);
}

/**
 * The query of a page's fields: each with its value and its definition, and the file's revision.
 * Before a save, pass the path's reading in `seen` so the API follows moves made since.
 */
export function pageFieldsQuery(nestId: string, path: string, seen: string | null = null) {
  return queryOptions({
    queryKey: pageFieldKeys.fields(nestId, path),
    queryFn: ({ signal }) =>
      readItems(
        apiGetLabelled(
          nestPath(nestId, "/items/fields", { path, ...seenField({ path, seen }) }),
          isPageFieldsAnswer,
          { signal },
        ),
      ),
    structuralSharing: keepReadings,
  });
}

/** Read a page's fields. */
export function usePageFields(nestId: string, path: string, { enabled = true } = {}) {
  return useQuery({ ...pageFieldsQuery(nestId, path), enabled });
}

/** Where a change to a page's frontmatter starts: the page as it was read. */
export type PageStart = SeenPath & {
  /** The revision it was read at. */
  revision: string;
  /** The file's text at that revision, sent when the file changed since. */
  text?: string;
  bom?: boolean;
  /** Save a read-only file too; asked of the person first. It stays read-only. */
  saveAnyway?: boolean;
};

/** How many requests one save sends at most, the first included. */
export const MOST_REQUESTS = 3;

/** The statuses whose body is an answer: the asks and Core's refusals. */
const ANSWERS = [403, 409, 422];

/** The server failed without a reason, so what it was sent may have been saved. */
export const isUnexplained = (error: unknown): error is ApiError =>
  error instanceof ApiError &&
  error.kind === "server" &&
  (error.code === null || error.code === "internal-error");

/** A change was sent, and whether it was saved is unknown. */
export class ResultUnknownError extends ApiError {
  override name = "ResultUnknownError";

  constructor({ kind, status, details, message }: ApiError) {
    super(kind, status, details, message);
  }
}

/**
 * Sends `body` to `route` from `start`. When the file changed since, it's sent again with the text
 * it was read at, if `start` has it; a file that kept changing while it was written is tried again.
 * Any other answer, a refusal included, is the result. `onAnswer` gets the answer of each try.
 * Throws `ResultUnknownError` when the server fails without a reason.
 */
export async function sendFromStart<Answer extends { status: string }>(
  route: string,
  start: PageStart,
  body: object,
  guard: Guard<Answer>,
  onAnswer?: (answer: Answer) => void,
): Promise<Answer> {
  const first: Record<string, unknown> = {
    path: start.path,
    ...seenField(start),
    revision: start.revision,
    ...body,
  };
  let sent = start.saveAnyway === true ? { ...first, saveAnyway: true } : first;
  for (let tries = 1; ; tries += 1) {
    const answer = await apiSend("POST", route, sent, guard, { answers: ANSWERS }).catch(
      (error: unknown) => {
        throw isUnexplained(error) ? new ResultUnknownError(error) : error;
      },
    );
    onAnswer?.(answer);
    const { text } = start;
    if (tries >= MOST_REQUESTS) return answer;
    if (answer.status === "send-start-text" && text !== undefined && !("startText" in sent)) {
      sent = { ...sent, startText: text, startBom: start.bom ?? false };
    } else if (answer.status !== "changed-again") {
      return answer;
    }
  }
}

/** Reads again the page's fields at `path`, and the views of a Collection it's in or is. */
function readPageAgain(client: QueryClient, nestId: string, path: string) {
  const collections = [path, parentPath(path)];
  return client.invalidateQueries({
    predicate: ({ queryKey: [scope, keyNestId, kind, keyPath] }) =>
      scope === "nest" &&
      keyNestId === nestId &&
      ((kind === "fields" && keyPath === path) ||
        (kind === "collection" && collections.includes(String(keyPath)))),
  });
}

/**
 * After a value save: a choice the Collection's field didn't list was added to it, and shows in
 * the fields of the Collection's page and of each of its items.
 */
function readCollectionFieldsAgain(client: QueryClient, nestId: string, path: string) {
  const collection = parentPath(path);
  return client.invalidateQueries({
    predicate: ({ queryKey: [scope, keyNestId, kind, keyPath] }) =>
      scope === "nest" &&
      keyNestId === nestId &&
      kind === "fields" &&
      typeof keyPath === "string" &&
      (keyPath === collection || parentPath(keyPath) === collection),
  });
}

/**
 * Sets or clears one of a page's field values. Answers Core's answer, a refusal included, with the
 * choices that any of its tries added.
 */
export function useSavePageField(nestId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({
      start,
      name,
      value,
    }: {
      start: PageStart;
      name: string;
      value: FrontmatterValue | null;
    }) => {
      const added = new Set<string>();
      let changed = false;
      try {
        const answer = await sendFromStart(
          nestPath(nestId, "/items/fields/value"),
          start,
          { name, value },
          isPageFieldSaveOutcome,
          (each) => {
            if ("added" in each) for (const choice of each.added) added.add(choice);
          },
        );
        // Refresh the Collection even if the value save failed. The new choice may already have been
        // added.
        changed = ["saved", "changed-again", "not-permitted", "read-only"].includes(answer.status);
        return "added" in answer ? { ...answer, added: [...added] } : answer;
      } finally {
        if (changed || added.size > 0) {
          await Promise.all([
            readPageAgain(client, nestId, start.path),
            readCollectionFieldsAgain(client, nestId, start.path),
          ]);
        }
      }
    },
  });
}

/**
 * Adds, renames or removes one of a page's own fields, or changes its type, choices or whether it
 * always shows or hides. Answers Core's answer, a refusal included.
 */
export function useChangePageField(nestId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ start, change }: { start: PageStart; change: PageFieldChange }) =>
      sendFromStart(
        nestPath(nestId, "/items/fields/change"),
        start,
        { change },
        isPageFieldChangeOutcome,
      ),
    onSuccess: (answer, { start }) =>
      answer.status === "saved" ? readPageAgain(client, nestId, start.path) : undefined,
  });
}
