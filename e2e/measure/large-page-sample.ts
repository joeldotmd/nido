// Large sample Pages for the measure scripts, counted in blocks as the `pages.warnAboveBlocks`
// limit counts them, nested ones included.
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { createPage, mdastParser, readPageDocument } from "@nido/core";
import { compactId, nestSegment, titleSlug } from "@nido/core/addresses";
import { largePageBody, type SampleNest } from "@nido/core/testing";
import { countBlocks } from "../../apps/web/src/components/nido/page/page-document-to-tiptap.js";

export type LargePage = {
  /** Its size in counted blocks, and in top-level blocks, which the editor draws one by one. */
  blocks: number;
  topLevel: number;
  /** Its address in the Web app, and its folder in the Nest. */
  url: string;
  path: string;
};

/**
 * How many top-level blocks of `largePageBody` reach each size in counted blocks. A body of `n`
 * blocks starts with the body of any smaller `n`, so one Page, read once, gives every size.
 */
async function topLevelSizes(nestPath: string, folder: string, sizes: number[]): Promise<number[]> {
  const path = `${folder}/probe`;
  await createPage(nestPath, path, { body: largePageBody(Math.max(...sizes)) });
  const document = await readPageDocument(nestPath, path, {
    parser: mdastParser,
    // The sample's links only point within the Page; where they lead doesn't change the count.
    resolveLink: async () => ({ kind: "broken", reason: "not-found", raw: "" }),
  });
  await rm(join(nestPath, path), { recursive: true, force: true });
  return sizes.map((size) => {
    let counted = 0;
    const reached = document.blocks.findIndex((block) => (counted += countBlocks([block])) >= size);
    if (reached === -1 || counted !== size) throw new Error(`No sample Page of ${size} blocks.`);
    return reached + 1;
  });
}

/** A Page's address in the Web app. */
const pageUrl = (nest: SampleNest, name: string, id: string) =>
  `/n/${nestSegment(nest.displayName, nest.id)}/p/${titleSlug(name)}-${compactId(id)}`;

/** Makes a Page of each size in `folder`, a new folder of `nest`, named `blocks-<size>`. */
export async function createLargePages(
  nest: SampleNest,
  folder: string,
  sizes: number[],
): Promise<LargePage[]> {
  await mkdir(join(nest.path, folder));
  const pages: LargePage[] = [];
  for (const [index, topLevel] of (await topLevelSizes(nest.path, folder, sizes)).entries()) {
    const name = `blocks-${sizes[index]}`;
    const path = `${folder}/${name}`;
    const { id } = await createPage(nest.path, path, { body: largePageBody(topLevel) });
    pages.push({ blocks: sizes[index]!, topLevel, url: pageUrl(nest, name, id), path });
  }
  return pages;
}

/** A Page body of a heading and one table: a header row and `rows` rows of four cells. */
export function largeTableBody(rows: number): string {
  const lines = ["| Item | Store | Price | Note |", "| ---- | ----- | ----: | ---- |"];
  for (let n = 1; n <= rows; n++) {
    lines.push(`| Item ${n} | Store ${n % 7} | ${(n * 37) % 500} | Note ${n} with **bold** |`);
  }
  return `# Table\n\n${lines.join("\n")}`;
}

/** Makes a Page of one table of `rows` rows in `folder`, a folder of `nest`, named `table-<rows>`. */
export async function createLargeTable(
  nest: SampleNest,
  folder: string,
  rows: number,
): Promise<{ rows: number; url: string; path: string }> {
  await mkdir(join(nest.path, folder), { recursive: true });
  const name = `table-${rows}`;
  const path = `${folder}/${name}`;
  const { id } = await createPage(nest.path, path, { body: largeTableBody(rows) });
  return { rows, url: pageUrl(nest, name, id), path };
}
