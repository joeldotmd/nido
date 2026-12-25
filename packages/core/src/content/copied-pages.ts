// A copy's Pages: each one with an ID in its frontmatter gets a new ID there, so the copy is a Page
// of its own. A Page folder that Keep both numbered, "notes (2)", gets the same number in its saved
// title, so the Pages list tells it from the original.

import { isDeepStrictEqual } from "node:util";
import { extname, posix } from "node:path";
import type { CatalogStateFileSystem } from "./catalog-state.js";
import { resolvePathWithinRoot } from "../filesystem/path-safety.js";
import { replaceFileText } from "../filesystem/replace-file.js";
import { parseFrontmatter } from "../utils/frontmatter.js";
import { frontmatterBounds } from "./frontmatter-bounds.js";
import { repositoryRootBelowNest } from "./git-repository.js";
import { saveItemIdentityRecord } from "./item-identity-records.js";
import { isWithin } from "./link-rewrite.js";
import { withReplacedMarkdownId } from "./markdown-id-write.js";
import { canWrite, readFileBytes } from "./move-links.js";
import { nidoMetadataFrom } from "./page-metadata.js";
import { savedTitle } from "./page-title.js";
import { decodeText } from "./read.js";
import type { ExecutableTransferFileSystem } from "./transfer-filesystem.js";
import { absoluteFromSnapshot } from "./transfer-snapshot.js";
import type {
  ContentIdentityMigration,
  ContentTransferSnapshot,
  CopiedPage,
  TransferTransaction,
} from "./transfer-types.js";

/** What a copied Page file says now: its ID and saved title, or null when it can't be read. */
type PageHead = { id: string | null; title: string | null };

function headOf(text: string): PageHead | null {
  try {
    const { data, matter } = parseFrontmatter(text);
    return { id: nidoMetadataFrom(data)?.id ?? null, title: savedTitle(data, matter) };
  } catch {
    return null;
  }
}

/** The frontmatter's data and the body, or null when they can't be read. */
function parts(text: string): { data: Record<string, unknown>; content: string } | null {
  try {
    const { data, content } = parseFrontmatter(text);
    return typeof data === "object" && data !== null ? { data, content } : null;
  } catch {
    return null;
  }
}

// A top-level `title:` line: its value, and a comment after it.
const TITLE_LINE = /^(title:[ \t]+)([^\r\n]*?)([ \t]+#[^\r\n]*)?[ \t]*$/mu;
const NUMBERED = / \((\d+)\)$/u;

/**
 * `title` with the number Keep both gave the copy: "Notes" and 2 make "Notes (2)". `replaces`: the
 * number the copied item's name ended with, which Keep both counted on from. The title loses it
 * only when it ends with that same number, so "Notes (2)" makes "Notes (3)", while "Budget (2026)"
 * makes "Budget (2026) (2)".
 */
export function numberedTitle(
  title: string,
  number: number,
  replaces: number | null = null,
): string {
  const base =
    replaces !== null && title.endsWith(` (${replaces})`) ? title.replace(NUMBERED, "") : title;
  return `${base} (${number})`;
}

/** The number Keep both gave a copied Page folder's name, and the one its name had before. */
export type TitleNumber = { number: number; replaces: number | null };

/**
 * `text` with its `title:` value numbered as `numberedTitle` says, quotes and comment kept, or null
 * when the title can't be changed that way and nothing else.
 */
function withNumberedTitle(text: string, from: string, to: string): string | null {
  const bounds = frontmatterBounds(text);
  if (!bounds) return null;
  const front = text.slice(0, bounds.closingAt);
  const line = TITLE_LINE.exec(front);
  if (!line) return null;
  const value = line[2]!;
  const quoted = /^(["']).*\1$/u.test(value) && value.length >= 2;
  const inner = quoted ? value.slice(1, -1) : value;
  const start = line.index + line[1]!.length + (quoted ? 1 : 0);
  // `to` is `from` with " (n)" added, or with its own number swapped for " (n)".
  const number = NUMBERED.exec(to)?.[0] ?? "";
  const kept =
    to.slice(0, to.length - number.length) === from ? inner : inner.replace(NUMBERED, "");
  const next = text.slice(0, start) + kept + number + text.slice(start + inner.length);

  const before = parts(text);
  const after = parts(next);
  if (!before || !after || before.content !== after.content) return null;
  if (!isDeepStrictEqual({ ...before.data, title: null }, { ...after.data, title: null })) {
    return null;
  }
  return headOf(text)?.title === from && headOf(next)?.title === to ? next : null;
}

/** The copy's text: `page`'s new ID and title in place of the original's. Null when it can't be. */
export function copiedPageText(text: string, page: CopiedPage): string | null {
  let next: string | null = text;
  if (page.id) next = withReplacedMarkdownId(next, page.id.to);
  if (next !== null && page.title) next = withNumberedTitle(next, page.title.from, page.title.to);
  return next;
}

/** The ID records a Page keeps, by the path of its Markdown file: `notes.md` or `notes/page.md`. */
function pageRecordsByFile(
  migrations: ContentIdentityMigration[],
): Map<string, ContentIdentityMigration> {
  const byFile = new Map<string, ContentIdentityMigration>();
  for (const migration of migrations) {
    if (migration.kind !== "page") continue;
    const isFile = extname(migration.sourcePath).toLowerCase() === ".md";
    byFile.set(isFile ? migration.sourcePath : `${migration.sourcePath}/page.md`, migration);
  }
  return byFile;
}

export type CopiedPagesPlan =
  | { status: "ready"; pages: CopiedPage[] }
  /** A Page whose `nido:` block can't be read, by its path in the snapshot. */
  | { status: "blocked"; path: string };

/** The Page a Markdown file is, by its path: a Page folder for `page.md`, else the file. */
function pageOf(path: string): string {
  return posix.basename(path) === "page.md" ? posix.dirname(path) : path;
}

/**
 * What the copy changes in its Pages. Every Markdown file with an ID gets a new one: the one its
 * copied record gets, when it has a record, so the two match. A copy Nido may not edit, or whose
 * ID it can't swap safely, keeps its new ID in a record instead. A Page whose `nido:` block can't
 * be read blocks the copy. `titleNumber`: the number Keep both gave the copied item's name, for
 * the title of a Page folder. `target`: the copy's Nest and its place there.
 */
export async function planCopiedPages(
  fs: ExecutableTransferFileSystem,
  sourceAbsolute: string,
  sourceNestPath: string | null,
  snapshot: ContentTransferSnapshot,
  migrations: ContentIdentityMigration[],
  newId: () => string,
  titleNumber: TitleNumber | null,
  target: { nestRootPath: string; path: string },
): Promise<CopiedPagesPlan> {
  const records = pageRecordsByFile(migrations);
  const pages: CopiedPage[] = [];
  // Repositories copied with it, by their snapshot path.
  const repositories = snapshot.entries
    .filter((entry) => posix.basename(entry.path) === ".git")
    .map((entry) => posix.dirname(entry.path));
  /** Whether Nido may not edit the copy of the file at `path`: in a repository, or read-only. */
  const leavesFile = async (path: string, absolute: string) =>
    repositories.some((repository) => repository === "." || isWithin(repository, path)) ||
    (await repositoryRootBelowNest(target.nestRootPath, posix.join(target.path, path), fs)) !==
      null ||
    // A copy keeps its original's mode.
    !(await canWrite(fs, absolute));
  for (const entry of snapshot.entries) {
    if (entry.kind !== "file") continue;
    const absolute = absoluteFromSnapshot(sourceAbsolute, entry.path);
    if (extname(absolute).toLowerCase() !== ".md") continue;
    const text = decodeText(await readFileBytes(fs, absolute));
    const head = text === null ? null : headOf(text);
    if (text === null) continue;
    const nestPath =
      sourceNestPath === null
        ? null
        : entry.path === "."
          ? sourceNestPath
          : posix.join(sourceNestPath, entry.path);
    const record = nestPath === null ? undefined : records.get(nestPath);
    /**
     * Leaves the file as copied, with a record giving the copy its new ID. A Page with a record of
     * its own already gets one for the copy, with that ID.
     */
    const recorded = (id: NonNullable<CopiedPage["id"]>) => {
      if (record) return;
      pages.push({
        path: entry.path,
        id,
        title: null,
        record: {
          nestRootPath: target.nestRootPath,
          path: pageOf(posix.join(target.path, entry.path)),
          id: id.to,
        },
      });
    };
    if (head === null) {
      // A Page whose metadata can't be read may still hold an ID that would be copied with it.
      if (text.includes("nido.page.v1")) return { status: "blocked", path: entry.path };
      continue;
    }

    const id = head.id ? { from: head.id, to: record?.targetId ?? newId() } : null;
    const isTitled = entry.path === "page.md" && snapshot.kind === "directory";
    const title =
      isTitled && titleNumber !== null && head.title
        ? {
            from: head.title,
            to: numberedTitle(head.title, titleNumber.number, titleNumber.replaces),
          }
        : null;
    if (!id && !title) continue;
    // Numbering the title only helps tell the copies apart. If we can't edit the file,
    // keep its title and record just the new ID.
    if (await leavesFile(entry.path, absolute)) {
      if (id) recorded(id);
      continue;
    }

    const page: CopiedPage = { path: entry.path, id, title };
    if (copiedPageText(text, page) !== null) {
      pages.push(page);
      continue;
    }
    // The title is only there to tell the copy apart, so one that can't change stays as it is.
    if (!id) continue;
    if (title && copiedPageText(text, { ...page, title: null }) !== null) {
      pages.push({ ...page, title: null });
      continue;
    }
    recorded(id);
  }
  return { status: "ready", pages };
}

/** The snapshot paths of the copied Pages the transfer edits, for checking the copy after. */
export function copiedPagePaths(tx: TransferTransaction): Set<string> {
  return new Set(tx.copiedPages.filter((page) => !page.record).map((page) => page.path));
}

/**
 * Writes each copied Page's new ID and title, once the copy is verified, or saves its record when
 * Nido may not edit the copy. Safe to run again: a Page already written is left. Throws, for
 * recovery, when a copied Page changed in between.
 */
export async function writeCopiedPages(
  fs: ExecutableTransferFileSystem,
  tx: TransferTransaction,
): Promise<void> {
  const targetRoot = resolvePathWithinRoot(tx.targetRootPath, tx.targetPath).absolutePath;
  for (const page of tx.copiedPages) {
    const absolute = absoluteFromSnapshot(targetRoot, page.path);
    const bytes = await readFileBytes(fs, absolute);
    const text = decodeText(bytes);
    const head = text === null ? null : headOf(text);
    const is = (side: "from" | "to") =>
      head !== null &&
      (page.id === null || head.id === page.id[side]) &&
      (page.title === null || head.title === page.title[side]);
    // The file isn't edited, and the copy was checked against the snapshot before this.
    if (page.record) {
      const stateFs: CatalogStateFileSystem = fs;
      await saveItemIdentityRecord(
        page.record.nestRootPath,
        {
          schema: "nido.item-identity.v1",
          id: page.record.id,
          kind: "page",
          path: page.record.path,
          status: "active",
        },
        stateFs,
      );
      continue;
    }
    if (is("to")) continue;
    const next = text !== null && is("from") ? copiedPageText(text, page) : null;
    if (next === null) {
      throw new Error(`The copied Page changed before it got its own ID: "${page.path}"`);
    }
    // The planner skips read-only files. A copy can still become read-only after planning.
    await replaceFileText(fs, absolute, next, bytes, { writeAnyway: true });
  }
}
