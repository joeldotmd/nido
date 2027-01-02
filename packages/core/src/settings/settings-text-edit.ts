import { applyEdits, format, modify, parse, type JSONPath } from "jsonc-parser";
import { SettingsError } from "./settings-errors.js";
import { BYTE_ORDER_MARK, isPlainObject, PARSE_OPTIONS } from "./settings-evaluate.js";
import {
  FOLDER_LAYOUTS_KEY,
  ICON_OVERRIDES_KEY,
  PROPERTY_LAYOUTS_KEY,
  type FolderLayoutEdit,
  type IconOverrideEdit,
  type PropertyLayoutEdit,
  type SettingsEdit,
} from "./settings-edits.js";
import {
  clientBlockKey,
  isClientOverridableKey,
  OLD_ACTIVITY_BAR_ORDER_KEY,
} from "./settings-keys.js";

/**
 * Preserve unrelated entries, including unknown roles. Remove empty themes and drop the override
 * key when none remain.
 */
function applyIconOverrideEdit(
  text: string,
  { theme, role, icon }: IconOverrideEdit,
  formattingOptions: DetectedFormatting,
): string {
  const root: unknown = text === "" ? {} : parse(text, [], PARSE_OPTIONS);
  const overrides = isPlainObject(root) ? root[ICON_OVERRIDES_KEY] : undefined;
  const roles = isPlainObject(overrides) ? overrides[theme] : undefined;
  // jsonc-parser can't add an entry under a value that isn't an object, and Nido mustn't replace
  // a hand-written value it can't edit.
  if (
    (overrides !== undefined && !isPlainObject(overrides)) ||
    (roles !== undefined && !isPlainObject(roles))
  ) {
    throw new SettingsError(
      "settings-file-invalid",
      `${ICON_OVERRIDES_KEY} in settings.json isn't an object. Fix it first; nothing was changed.`,
    );
  }
  const edit = (path: JSONPath, value: unknown) =>
    modifyKeepingSiblings(text, path, value, formattingOptions);
  if (icon) {
    // An empty object has no siblings to keep, and only jsonc-parser's own formatting lays out
    // its braces around the new entry.
    const parent = roles ?? overrides ?? root;
    if (isPlainObject(parent) && Object.keys(parent).length === 0) {
      const path = [ICON_OVERRIDES_KEY, theme, role];
      return applyEdits(text, modify(text, path, icon, { formattingOptions }));
    }
    return edit([ICON_OVERRIDES_KEY, theme, role], icon);
  }
  if (!isPlainObject(roles) || !Object.hasOwn(roles, role)) return text;
  if (Object.keys(roles).length > 1) return edit([ICON_OVERRIDES_KEY, theme, role], undefined);
  if (isPlainObject(overrides) && Object.keys(overrides).length > 1) {
    return edit([ICON_OVERRIDES_KEY, theme], undefined);
  }
  return edit([ICON_OVERRIDES_KEY], undefined);
}

/**
 * Changes one entry of `key`, a setting that keeps layouts by ID, and leaves every other entry as
 * written. Removing the last entry removes the key.
 */
function applyLayoutEdit(
  text: string,
  key: typeof FOLDER_LAYOUTS_KEY | typeof PROPERTY_LAYOUTS_KEY,
  { id, layout }: FolderLayoutEdit | PropertyLayoutEdit,
  formattingOptions: DetectedFormatting,
): string {
  const root: unknown = text === "" ? {} : parse(text, [], PARSE_OPTIONS);
  const layouts = isPlainObject(root) ? root[key] : undefined;
  if (layouts !== undefined && !isPlainObject(layouts)) {
    throw new SettingsError(
      "settings-file-invalid",
      `${key} in settings.json isn't an object. Fix it first; nothing was changed.`,
    );
  }
  const edit = (path: JSONPath, value: unknown) =>
    modifyKeepingSiblings(text, path, value, formattingOptions);
  if (layout) {
    // As for icon overrides: only jsonc-parser's own formatting lays out an empty object's braces.
    const parent = layouts ?? root;
    if (isPlainObject(parent) && Object.keys(parent).length === 0) {
      return applyEdits(text, modify(text, [key, id], layout, { formattingOptions }));
    }
    return edit([key, id], layout);
  }
  if (!isPlainObject(layouts) || !Object.hasOwn(layouts, id)) return text;
  if (Object.keys(layouts).length > 1) return edit([key, id], undefined);
  return edit([key], undefined);
}

export type DetectedFormatting = { tabSize: number; insertSpaces: boolean; eol: string };

// Edits follow the file's own line endings and indentation. A new file gets two spaces and "\n".
export function detectFormatting(text: string): DetectedFormatting {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const indent = /^([ \t]+)\S/m.exec(text)?.[1];
  if (indent?.startsWith("\t")) return { tabSize: 4, insertSpaces: false, eol };
  return { tabSize: indent?.length ?? 2, insertSpaces: true, eol };
}

/**
 * Limit formatting to the edit because jsonc-parser can also expand a neighboring single-line
 * object.
 */
export function modifyKeepingSiblings(
  text: string,
  path: JSONPath,
  value: unknown,
  formattingOptions: DetectedFormatting,
): string {
  let next = text;
  for (const edit of modify(text, path, value, {})) {
    next = applyEdits(next, [edit]);
    // A removal inserts nothing, so the range covers the gap it leaves and the character either side.
    let end = edit.offset + edit.content.length;
    if (!edit.content) while (/\s/.test(next.charAt(end))) end++;
    const start = edit.content ? edit.offset : Math.max(edit.offset - 1, 0);
    const changed = { offset: start, length: end - start + (edit.content ? 0 : 1) };
    // On a short range, jsonc-parser takes the line ending from the text instead of the options.
    const layout = format(next, changed, formattingOptions).map((whitespace) => ({
      ...whitespace,
      content: whitespace.content.replace(/\r\n|\r|\n/g, formattingOptions.eol),
    }));
    next = applyEdits(next, layout);
  }
  return next;
}

/** Refuses a client block that isn't an object, which jsonc-parser can't add a key under. */
function checkClientBlock(text: string, block: string): void {
  const root: unknown = text === "" ? {} : parse(text, [], PARSE_OPTIONS);
  const value = isPlainObject(root) ? root[block] : undefined;
  if (value !== undefined && !isPlainObject(value)) {
    throw new SettingsError(
      "settings-file-invalid",
      `${block} in settings.json isn't an object. Fix it first; nothing was changed.`,
    );
  }
}

/** Removes a client block left empty by an unset. */
function withoutEmptyBlock(
  text: string,
  block: string,
  formattingOptions: DetectedFormatting,
): string {
  const root: unknown = parse(text, [], PARSE_OPTIONS);
  const value = isPlainObject(root) ? root[block] : undefined;
  if (!isPlainObject(value) || Object.keys(value).length > 0) return text;
  return applyEdits(text, modify(text, [block], undefined, { formattingOptions }));
}

/**
 * Call it only on readable text, with a validated edit. Comments, key order and formatting
 * survive. With a client, the keys a client may set go in its block, which is removed once empty.
 * Returns `text` unchanged when nothing changes.
 */
export function applySettingsEdits(text: string, edit: SettingsEdit): string {
  if (text.startsWith(BYTE_ORDER_MARK)) {
    return BYTE_ORDER_MARK + applySettingsEdits(text.slice(1), edit);
  }

  const startsEmpty = text.trim() === "";
  const formattingOptions = detectFormatting(text);
  let next = startsEmpty ? "" : text;
  const block = edit.client && clientBlockKey(edit.client);
  const pathFor = (key: string): JSONPath =>
    block && isClientOverridableKey(key) ? [block, key] : [key];
  if (block) checkClientBlock(next, block);
  for (const [key, value] of edit.set) {
    next = applyEdits(next, modify(next, pathFor(key), value, { formattingOptions }));
  }
  const changesLayout =
    edit.unset.includes("layout.views") || edit.set.some(([key]) => key === "layout.views");
  const unset = changesLayout ? [...edit.unset, OLD_ACTIVITY_BAR_ORDER_KEY] : edit.unset;
  for (const key of unset) {
    // jsonc-parser throws when asked to remove a key from an empty document.
    if (next === "") continue;
    next = applyEdits(next, modify(next, pathFor(key), undefined, { formattingOptions }));
  }
  if (block && next !== "" && edit.unset.some(isClientOverridableKey)) {
    next = withoutEmptyBlock(next, block, formattingOptions);
  }
  if (edit.iconOverride) next = applyIconOverrideEdit(next, edit.iconOverride, formattingOptions);
  if (edit.folderLayout) {
    next = applyLayoutEdit(next, FOLDER_LAYOUTS_KEY, edit.folderLayout, formattingOptions);
  }
  if (edit.propertyLayout) {
    next = applyLayoutEdit(next, PROPERTY_LAYOUTS_KEY, edit.propertyLayout, formattingOptions);
  }

  if (!startsEmpty) return next;
  return next === "" ? text : `${next}${formattingOptions.eol}`;
}
