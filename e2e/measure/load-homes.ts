// The throwaway Homes `measure:load` opens, from the demo sample Home up to one of about 42,000
// entries. Each gets a catalog index, as the background monitor would have written.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createPage, createProject, refreshNestCatalog } from "@nido/core";
import { compactId, nestSegment, titleSlug } from "@nido/core/addresses";
import { buildSampleHome, largePageBody } from "@nido/core/testing";
import { createLargePages, type LargePage } from "./large-page-sample.js";

export const SIZES = ["S", "M", "L", "XL"] as const;
export type Size = (typeof SIZES)[number];

type Extra = {
  projects: number;
  pages: number;
  files: number;
  largeFolder: boolean;
  longPages: number[];
};

/**
 * What each size adds to the demo Home. S is the demo Home as the journeys use it. L is about the
 * size of a large personal Nest, with a folder of 5,000 files and long Pages.
 */
const EXTRAS: Record<Size, Extra | null> = {
  S: null,
  M: { projects: 20, pages: 300, files: 2_000, largeFolder: false, longPages: [] },
  L: { projects: 60, pages: 1_200, files: 3_000, largeFolder: true, longPages: [1_000] },
  XL: { projects: 150, pages: 4_000, files: 30_000, largeFolder: true, longPages: [] },
};

export type LoadHome = {
  size: Size;
  homePath: string;
  nestId: string;
  nestPath: string;
  /** The Nest's address in the Web app. */
  nestUrl: string;
  /** Entries in the Nest's catalog index. */
  entries: number;
  /** A folder to open, and the folder of 5,000 files when there is one. */
  folder: string;
  largeFolder: string | null;
  /** A Page with an ID, its path and its address. */
  page: { path: string; id: string; url: string };
  longPage: LargePage | null;
};

// A tiny valid PNG, so Preview has real images to show.
const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d4948445200000001000000010806000000" +
    "1f15c4890000000d49444154789c6360f80f0000010101001a0b45a50000000049454e44ae426082",
  "hex",
);

/** The `n`th sample file: one of five kinds, in turn. */
function sampleFile(n: number): [string, string | Buffer] {
  switch (n % 5) {
    case 0:
      return [`note-${n}.md`, `# Note ${n}\n\nPlain Markdown, not a Page.\n\n- one\n- two\n`];
    case 1:
      return [`data-${n}.json`, JSON.stringify({ n, name: `item ${n}`, tags: ["a", "b"] })];
    case 2:
      return [`script-${n}.ts`, `export const value${n} = ${n};\n`];
    case 3:
      return [`image-${n}.png`, PNG];
    default:
      return [`log-${n}.txt`, `line ${n}\n`.repeat(20)];
  }
}

const pageUrl = (nestUrl: string, path: string, id: string) =>
  `${nestUrl}/p/${titleSlug(path.split("/").pop()!)}-${compactId(id)}`;

/** Builds the Home of `size` in `dir`. */
export async function buildLoadHome(dir: string, size: Size): Promise<LoadHome> {
  const extra = EXTRAS[size];
  const home = await buildSampleHome(dir, {
    variant: "demo",
    largeFolder: extra?.largeFolder ?? false,
  });
  const nest = home.nests[0]!;
  const nestUrl = `/n/${nestSegment(nest.displayName, nest.id)}`;
  // The demo's Page with code blocks, for S; a Page among the added ones, for the others.
  let page = { path: "resources/syntax-tour", id: "" };
  let longPage: LargePage | null = null;
  if (extra) {
    for (let n = 0; n < extra.projects; n++) {
      await createProject(nest.path, `projects/project-${String(n).padStart(3, "0")}`, {
        subtype: n % 3 === 0 ? "software" : "general",
      });
    }
    // 25 Pages to an area folder, every fourth area one level deeper.
    for (let n = 0; n < extra.pages; n++) {
      const area = Math.floor(n / 25);
      const folder = area % 4 === 3 ? `areas/area-${area}/topic-${area}` : `areas/area-${area}`;
      await mkdir(join(nest.path, folder), { recursive: true });
      const made = await createPage(nest.path, `${folder}/page-${n}`, { body: largePageBody(20) });
      if (n === 0) page = { path: `${folder}/page-${n}`, id: made.id };
    }
    // 20 files to a folder, three levels down.
    for (let n = 0; n < extra.files; n++) {
      const box = Math.floor(n / 20);
      const folder = `resources/library/shelf-${Math.floor(box / 20)}/box-${box}`;
      if (n % 20 === 0) await mkdir(join(nest.path, folder), { recursive: true });
      const [name, body] = sampleFile(n);
      await writeFile(join(nest.path, folder, name), body);
    }
    if (extra.longPages.length > 0) {
      [longPage = null] = await createLargePages(nest, "resources/long-pages", extra.longPages);
    }
  }
  const { index } = await refreshNestCatalog(nest.path);
  if (page.id === "") {
    const entry = index.entries.find((each) => each.path === page.path);
    if (!entry?.id) throw new Error(`The demo Home has no Page at ${page.path}.`);
    page.id = entry.id;
  }
  return {
    size,
    homePath: home.homePath,
    nestId: nest.id,
    nestPath: nest.path,
    nestUrl,
    entries: index.entries.length,
    folder: extra ? "areas" : "resources",
    largeFolder: extra?.largeFolder ? "resources/large-folder" : null,
    page: { ...page, url: pageUrl(nestUrl, page.path, page.id) },
    longPage: longPage && {
      ...longPage,
      url: longPage.url.replace(/^\/n\/[^/]+/, nestUrl),
    },
  };
}
