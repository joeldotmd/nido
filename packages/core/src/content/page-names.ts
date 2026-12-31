// Naming rules apply to the folder. The page keeps its original title.

import { MAX_NAME_BYTES } from "../filesystem/nest-exclusions.js";
import type {
  PAGE_NAME_CASE_VALUES,
  PAGE_NAME_SEPARATOR_VALUES,
} from "../settings/setting-choices.js";
import { replaceControlCharacters } from "../utils/control-characters.js";

/** Word separator and capitalization for folder names. */
export type PageNaming = { separator: "-" | "_" | "." | " "; lowercase: boolean };

export const DEFAULT_PAGE_NAMING: PageNaming = { separator: "-", lowercase: true };

const SEPARATORS = { dash: "-", underscore: "_", period: ".", space: " " } as const;

/** Convert `pages.nameSeparator` and `pages.nameCase` to folder naming options. */
export function pageNamingFromSettings(values: {
  "pages.nameSeparator": (typeof PAGE_NAME_SEPARATOR_VALUES)[number];
  "pages.nameCase": (typeof PAGE_NAME_CASE_VALUES)[number];
}): PageNaming {
  return {
    separator: SEPARATORS[values["pages.nameSeparator"]],
    lowercase: values["pages.nameCase"] === "lowercase",
  };
}

// Replace control characters with spaces before removing characters that file systems disallow.
const REFUSED = /[/\\:*?"<>|]/gu;

// Reserved names still match with an extension or different capitalization, as in `CON.txt`.
const RESERVED = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/iu;

/** Whether Windows reserves this file or folder name. */
export function isReservedName(name: string): boolean {
  return RESERVED.test(name);
}

const utf8 = new TextEncoder();

/** Trim whole code points from `name` until the result and `suffix` fit the byte limit. */
function fitBytes(name: string, suffix = ""): string {
  // UTF-8 needs at least one byte per UTF-16 code unit. Trim the excess up front so the loop never
  // recounts an entire long title.
  const characters = Array.from(name.slice(0, 2 * MAX_NAME_BYTES));
  const bytes = () => utf8.encode(characters.join("") + suffix).length;
  while (characters.length > 0 && bytes() > MAX_NAME_BYTES) characters.pop();
  return characters.join("");
}

function trimEnds(name: string, separator: string): string {
  // A leading dot hides the folder. Windows drops trailing dots and spaces.
  let start = 0;
  let end = name.length;
  const loose = (character: string) =>
    character === separator || character === "." || character === " ";
  while (start < end && loose(name[start]!)) start += 1;
  while (end > start && loose(name[end - 1]!)) end -= 1;
  return name.slice(start, end);
}

/**
 * Apply the case and separator settings, replace control characters with spaces, and remove
 * disallowed characters. Trim dots, spaces, and separators from both ends before and after
 * shortening to 255 bytes. Return null for an empty result. Leave reserved names for the caller to
 * number or reject.
 */
export function nameFromTitle(
  title: string,
  naming: PageNaming = DEFAULT_PAGE_NAMING,
): string | null {
  const { separator } = naming;
  const cased = naming.lowercase ? title.toLowerCase() : title;
  const joined = replaceControlCharacters(cased.normalize("NFC"))
    .replace(REFUSED, "")
    .split(/\s+/u)
    .filter((word) => word !== "")
    .join(separator);
  const name = trimEnds(fitBytes(trimEnds(joined, separator)), separator);
  return name === "" ? null : name;
}

/**
 * Insert the number before a reserved name's first period so the base name changes too. Use a dash
 * there if the separator is a period.
 */
function numbered(name: string, number: number, separator: string): string {
  const dot = name.indexOf(".");
  if (isReservedName(name) && dot > 0) {
    const suffix = `${separator === "." ? "-" : separator}${number}`;
    const rest = name.slice(dot);
    return `${fitBytes(name.slice(0, dot), suffix + rest)}${suffix}${rest}`;
  }
  const suffix = `${separator}${number}`;
  return fitBytes(name, suffix) + suffix;
}

const MAX_NUMBER = 10_000;

/**
 * Try the original name, then numbers 2 through 9999 with the chosen separator. Skip reserved names
 * and return null if no candidate is free.
 */
export async function freePageName(
  name: string,
  isTaken: (candidate: string) => Promise<boolean>,
  naming: PageNaming = DEFAULT_PAGE_NAMING,
): Promise<string | null> {
  for (const candidate of candidateNames(name, naming)) {
    if (!(await isTaken(candidate))) return candidate;
  }
  return null;
}

function* candidateNames(name: string, naming: PageNaming): Generator<string> {
  if (!isReservedName(name)) yield name;
  for (let number = 2; number < MAX_NUMBER; number += 1) {
    const candidate = numbered(name, number, naming.separator);
    if (!isReservedName(candidate)) yield candidate;
  }
}

/**
 * Try the requested folder name first, then its numbered variants.
 * Treat `current` as available so the page can keep its own folder name and number.
 * Return `null` if no name is available.
 */
export function freeRenameName(
  name: string,
  current: string,
  listed: readonly string[],
  naming: PageNaming = DEFAULT_PAGE_NAMING,
): string | null {
  // A Nest can move to a case-insensitive disk, so treat Notes and notes as the same name.
  const sameKey = (other: string) => other.normalize("NFC").toLowerCase();
  const taken = new Set(listed.map(sameKey));
  // Count the current folder name as available so the page can reuse its number.
  taken.delete(sameKey(current));
  for (const candidate of candidateNames(name, naming)) {
    if (!taken.has(sameKey(candidate))) return candidate;
  }
  return null;
}
