// Build-time only: the generated icon data files, as a map of path → JSON text.
// Paths are relative to the data version folder (`icon-data/<version>/`).
import type {
  IconFile,
  IconIndex,
  IconIndexEntry,
  IconLibraryFile,
  IconOldNames,
} from "../../../packages/ui/src/icons/icon-data-types.ts";
import { nameWords, type ExtractedLibrary } from "./extract-icons.ts";

/** Parses `icon-synonyms.txt`: one comma-separated group per line, `#` comments. */
export function parseSynonyms(text: string): string[][] {
  const seen = new Map<string, number>();
  const groups: string[][] = [];
  text.split("\n").forEach((line, index) => {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) return;
    const group = trimmed.split(",").map((word) => word.trim());
    for (const word of group) {
      if (!/^[a-z0-9]+$/.test(word)) {
        throw new Error(
          `icon-synonyms.txt line ${index + 1}: "${word}" isn't one lower-case word.`,
        );
      }
      const earlier = seen.get(word);
      if (earlier !== undefined) {
        throw new Error(
          `icon-synonyms.txt line ${index + 1}: "${word}" is already in the group on line ${earlier}.`,
        );
      }
      seen.set(word, index + 1);
    }
    groups.push(group);
  });
  return groups;
}

const unique = (values: Iterable<string>) => [...new Set(values)];

function indexEntry(
  library: ExtractedLibrary,
  icon: ExtractedLibrary["icons"][number],
): IconIndexEntry {
  const allNames = [icon.name, ...icon.oldNames].map(nameWords);
  const tags = unique(
    icon.tags.flatMap((tag) => tag.toLowerCase().split(/[^a-z0-9]+/)).filter(Boolean),
  );
  return {
    library: library.library,
    name: icon.name,
    names: unique(allNames.map((words) => words.join(" "))),
    words: unique(allNames.flat()),
    ...(tags.length > 0 ? { tags } : {}),
  };
}

export function buildIconDataFiles(
  libraries: ExtractedLibrary[],
  synonyms: string[][],
): Map<string, string> {
  const files = new Map<string, string>();
  const index: IconIndex = {
    libraries: Object.fromEntries(
      libraries.map(({ library, version, license }) => [library, { version, license }]),
    ),
    synonyms,
    icons: libraries.flatMap((library) => library.icons.map((icon) => indexEntry(library, icon))),
  };
  files.set("index.json", JSON.stringify(index));
  for (const { library, version, license, icons } of libraries) {
    const libraryFile: IconLibraryFile = {
      library,
      version,
      license,
      icons: icons.map(({ name, drawing }) => ({ name, drawing })),
    };
    files.set(`${library}/icons.json`, JSON.stringify(libraryFile));
    const oldNames: IconOldNames = Object.fromEntries(
      icons.flatMap((icon) =>
        [...icon.oldNames, ...icon.hiddenNames].map((old) => [old, icon.name]),
      ),
    );
    files.set(`${library}/old-names.json`, JSON.stringify(oldNames));
    for (const { name, drawing } of icons) {
      const iconFile: IconFile = { name, drawing };
      files.set(`${library}/icons/${name}.json`, JSON.stringify(iconFile));
    }
  }
  return files;
}
