import { posix } from "node:path";
import { frontmatterBounds } from "./frontmatter-bounds.js";
import { readNidoPageMetadata } from "./page-metadata.js";

export type NewTextErrorCode =
  /** Omit frontmatter from the text because Nido writes it for each new page. */
  | "has-frontmatter"
  /** Only Nido assigns page IDs. Copying an ID would give two pages the same ID. */
  | "has-page-id";

/** Core rejected the text for a new page or file before writing anything. */
export class NewTextError extends Error {
  constructor(
    readonly code: NewTextErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "NewTextError";
  }
}

export type PageIdInText =
  | { kind: "none" }
  | { kind: "id"; id: string }
  /** There's a `nido:` block, but Nido can't read it. */
  | { kind: "unreadable" };

const NIDO_FIELD = /(?:^|[\s{,])["']?nido["']?[ \t]*:/u;

/** What the frontmatter at the start of `text` says about the page's ID. */
export function pageIdInText(text: string): PageIdInText {
  const bounds = frontmatterBounds(text);
  try {
    const metadata = readNidoPageMetadata(text);
    if (metadata === null) return { kind: "none" };
    // The parser also reads frontmatter that never closes. Nothing else in Nido does.
    return bounds ? { kind: "id", id: metadata.id } : { kind: "unreadable" };
  } catch {
    const head = bounds ? text.slice(0, bounds.bodyStart) : text;
    return { kind: NIDO_FIELD.test(head) ? "unreadable" : "none" };
  }
}

export const isMarkdownFile = (path: string): boolean =>
  posix.extname(path).toLowerCase() === ".md";

const withoutBom = (text: string) => text.replace(/^\uFEFF/u, "");

export function checkNewPageText(title: string, text: string): void {
  if (frontmatterBounds(withoutBom(text)) === null) return;
  throw new NewTextError(
    "has-frontmatter",
    `Unable to create \`${title}\`: remove the frontmatter from the page text`,
  );
}

export function checkNewFileText(name: string, text: string): void {
  if (!isMarkdownFile(name) || pageIdInText(withoutBom(text)).kind === "none") return;
  throw new NewTextError(
    "has-page-id",
    `Unable to create \`${name}\`: the text contains a page ID or unreadable page metadata`,
  );
}
