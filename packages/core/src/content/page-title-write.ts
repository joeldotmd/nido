// Edit `title:` and `nido.name` in place to preserve the rest of the file, with `editFrontmatter`.

import { isDeepStrictEqual } from "node:util";
import { parseFrontmatter } from "../utils/frontmatter.js";
import { editFrontmatter } from "./frontmatter-edit.js";
import { nidoMetadataFrom } from "./page-metadata.js";
import { savedTitle } from "./page-title.js";

/** A missing title or folder name has a null value. */
export type TitleAndName = { title: string | null; name: string | null };

/** Return null if the frontmatter or `nido:` block can't be read. */
export function readTitleAndName(text: string): TitleAndName | null {
  try {
    const { data, matter: front } = parseFrontmatter(text);
    const nido = nidoMetadataFrom(data);
    if (nido === null) return null;
    return {
      title: savedTitle(data, front),
      name: typeof nido.name === "string" ? nido.name : null,
    };
  } catch {
    return null;
  }
}

/**
 * Set the title and name, removing either field if its value is null. Return null if the
 * frontmatter lacks a `nido:` block with an ID or if the edit would change how other fields parse.
 * Preserve the rest of the file.
 */
export function withTitleAndName(text: string, next: TitleAndName): string | null {
  const titled = editFrontmatter(
    text,
    next.title === null
      ? { kind: "remove-field", name: "title" }
      : { kind: "set-field", name: "title", value: next.title },
  );
  if (!titled.ok) return null;
  const named = editFrontmatter(
    titled.text,
    next.name === null
      ? { kind: "remove-nido", path: ["name"] }
      : { kind: "set-nido", path: ["name"], value: next.name },
  );
  if (!named.ok) return null;
  return isDeepStrictEqual(readTitleAndName(named.text), next) ? named.text : null;
}
