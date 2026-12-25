// The one definition of the icon data files' format: the build-time generator
// (`apps/web/icon-data/`) writes these types and the browser checks files against them. The
// generator imports this file by its path, outside the package's exports, so its imports within the
// package are relative.
import { ICON_LIBRARIES, type IconLibraryId } from "@nido/core/icon-roles";
import { isRecord } from "../is-record.ts";

/** `[tag, attrs]`, or `[tag, attrs, children]` for Solar's nested groups. */
export type IconNode =
  | [tag: string, attrs: Record<string, string | number>]
  | [tag: string, attrs: Record<string, string | number>, children: IconNode[]];
export type SolarDrawing = { linear: IconNode[]; bold: IconNode[] };
export type IconDrawing = IconNode[] | SolarDrawing;

/** `<library>/icons/<name>.json`: one main icon's drawing. */
export type IconFile = { name: string; drawing: IconDrawing };

/** A library's package version and license, as `index.json` and its drawings file record them. */
export type IconLibraryInfo = { version: string; license: string };

/** `<library>/icons.json`: every main icon's drawing, which the icon picker loads at once. */
export type IconLibraryFile = IconLibraryInfo & { library: IconLibraryId; icons: IconFile[] };

/** `<library>/old-names.json`: old and hidden names → the main name they draw. */
export type IconOldNames = Record<string, string>;

/** One searchable icon in `index.json`. Old names live in their main icon's entry. */
export type IconIndexEntry = {
  library: IconLibraryId;
  name: string;
  /** The main name and each old name, as space-joined name words ("house", "home"). */
  names: string[];
  /** Every name word of the main and old names. */
  words: string[];
  /** Lucide's official tags, split into words. */
  tags?: string[];
};

/** `index.json`: what the icon picker searches. */
export type IconIndex = {
  libraries: Partial<Record<IconLibraryId, IconLibraryInfo>>;
  /** Groups of words that mean the same, from `icon-synonyms.txt`. */
  synonyms: string[][];
  icons: IconIndexEntry[];
};

function isIconNode(value: unknown): value is IconNode {
  if (!Array.isArray(value) || (value.length !== 2 && value.length !== 3)) return false;
  const [tag, attrs, children]: unknown[] = value;
  return (
    typeof tag === "string" &&
    isRecord(attrs) &&
    Object.values(attrs).every((attr) => typeof attr === "string" || typeof attr === "number") &&
    (children === undefined || isIconNodes(children))
  );
}

function isIconNodes(value: unknown): value is IconNode[] {
  return Array.isArray(value) && value.every(isIconNode);
}

/** Whether `value` is a drawing in the shape `library` uses: Solar has Linear and Bold. */
export function isIconDrawing(value: unknown, library: IconLibraryId): value is IconDrawing {
  return library === "solar"
    ? isRecord(value) && isIconNodes(value.linear) && isIconNodes(value.bold)
    : isIconNodes(value);
}

export function isIconFile(value: unknown, library: IconLibraryId): value is IconFile {
  return isRecord(value) && typeof value.name === "string" && isIconDrawing(value.drawing, library);
}

const isStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

function isIconIndexEntry(entry: unknown): entry is IconIndexEntry {
  return (
    isRecord(entry) &&
    ICON_LIBRARIES.some((library) => library === entry.library) &&
    typeof entry.name === "string" &&
    isStrings(entry.names) &&
    isStrings(entry.words) &&
    (entry.tags === undefined || isStrings(entry.tags))
  );
}

export function isIconIndex(value: unknown): value is IconIndex {
  return (
    isRecord(value) &&
    isRecord(value.libraries) &&
    Array.isArray(value.synonyms) &&
    value.synonyms.every(isStrings) &&
    Array.isArray(value.icons) &&
    value.icons.every(isIconIndexEntry)
  );
}
