/** Update links to moved blocks across the Nest. */

import { join, posix } from "node:path";
import { nodeFileSystem } from "../../filesystem/filesystem.js";
import { isGitPath } from "../../filesystem/nest-exclusions.js";
import { readNestCatalog } from "../catalog-items.js";
import type { SkippedLinkPage } from "../content-contract.js";
import { isWithin } from "../link-rewrite.js";
import { catalogMarkdownFiles, eachLimited } from "../move-links.js";
import {
  rewritePageFile,
  type PageFileSaveOptions,
  type PageRewrite,
} from "../page-edit/page-file-save.js";
import { decodeText } from "../read.js";
import type { ChangedPage } from "./block-move-texts.js";
import { mayLinkTo, pointToMoved, type LinkOptions, type MovedPlaces } from "./links-to-moved.js";

/** A page folder uses `page.md`. A single-file page uses its own path. */
export const itemPathOf = (file: string) =>
  posix.basename(file) === "page.md" ? posix.dirname(file) : file;

/** Changes the links to the moved blocks in every page but the one they left. */
export async function pointOtherPages(
  nestRoot: string,
  moved: MovedPlaces,
  options: LinkOptions & Pick<PageFileSaveOptions, "fs" | "platform">,
) {
  const links: { updated: number; skipped: SkippedLinkPage[]; changed: ChangedPage[] } = {
    updated: 0,
    skipped: [],
    changed: [],
  };
  if (moved.places.size === 0) return links;
  const catalog = await readNestCatalog(nestRoot, nodeFileSystem, { fresh: true });
  const files = catalogMarkdownFiles(catalog.entries).filter((file) => file !== moved.from.file);
  await eachLimited(files, async (file) => {
    const path = itemPathOf(file);
    const skip = (reason: SkippedLinkPage["reason"]) => links.skipped.push({ path, reason });
    // Skip missing files and files that can't be decoded as text.
    const now = decodeText(
      await nodeFileSystem
        .readBytes(join(nestRoot, ...file.split("/")))
        .catch(() => new Uint8Array()),
    );
    if (now === null || !mayLinkTo(moved, now)) return;
    const pointed = await pointToMoved(now, file, moved, options);
    if (pointed === null) return void skip("unreadable");
    if (pointed.links === 0) return;
    if (catalog.repositories.some((repository) => isWithin(repository, file)) || isGitPath(file)) {
      return void skip("git-repository");
    }
    const result = await rewritePageFile<{ links: number; page: ChangedPage }, null>(
      nestRoot,
      path,
      false,
      options,
      async ({ text }): Promise<PageRewrite<{ links: number; page: ChangedPage }, null>> => {
        const again = await pointToMoved(text, file, moved, options);
        return again === null || again.links === 0
          ? { answer: null }
          : {
              write: again.text,
              saved: {
                links: again.links,
                page: { path, role: "link", before: text, after: again.text },
              },
            };
      },
    ).catch(() => null);
    if (result === null) skip("unreadable");
    else if ("saved" in result) {
      links.updated += result.saved.links;
      links.changed.push(result.saved.page);
    } else if ("status" in result) skip(result.status);
  });
  links.skipped.sort((left, right) => left.path.localeCompare(right.path));
  return links;
}
