import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSampleHome, type SampleNest } from "../testing/sample-home.js";
import { BROKEN_PAGE } from "../testing/sample-home-content.js";
import type {
  BlockData,
  LinkTarget,
  PageBlock,
  PageDocument,
  PageLinks,
  SourceRange,
} from "./content-contract.js";
import { buildIdMap } from "./id-map.js";
import { resolveLink } from "./link-resolution.js";
import { mdastParser } from "./markdown/mdast-parser.js";
import {
  readPageDocument,
  readPageDocumentUnless,
  readPageLinks,
  type ReadPageDocumentOptions,
} from "./page-document.js";
import { ContentReadError } from "./read.js";

const BLOCK_ID = "019a4b2e-0000-7000-8000-0000000000b1";

let dir = "";
let nest: SampleNest;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-page-document-"));
  nest = (await buildSampleHome(dir, { variant: "demo" })).nests[0]!;
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function options(): Promise<ReadPageDocumentOptions> {
  const idMap = await buildIdMap(nest.path, { fresh: true });
  return {
    parser: mdastParser,
    resolveLink: (pagePath, link) =>
      resolveLink(nest.path, pagePath, link, { nestId: nest.id, idMap }),
  };
}

async function read(path: string): Promise<PageDocument> {
  return readPageDocument(nest.path, path, await options());
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

async function readSource(name: string, source: string | Uint8Array): Promise<PageDocument> {
  await writeFile(join(nest.path, "inbox", name), source);
  return read(`inbox/${name}`);
}

/** Each block as its type and the parts a test names, children nested. */
function outline(blocks: PageBlock[]): unknown[] {
  return blocks.map((block) => {
    const { type } = block.data;
    return block.children.length ? { [type]: outline(block.children) } : type;
  });
}

function isDataOf<T extends BlockData["type"]>(
  data: BlockData | undefined,
  type: T,
): data is Extract<BlockData, { type: T }> {
  return data?.type === type;
}

function dataOf<T extends BlockData["type"]>(block: PageBlock | undefined, type: T) {
  const data = block?.data;
  if (!isDataOf(data, type)) throw new Error(`Expected a ${type} block, found ${data?.type}`);
  return data;
}

describe("reading a Page document", () => {
  test("gives the Page's ID, role, revision and frontmatter range; only `text` has the frontmatter", async () => {
    const path = "resources/syntax-tour";
    const bytes = await readFile(join(nest.path, path, "page.md"));
    const text = bytes.toString("utf8");
    const document = await read(path);
    expect(document).toMatchObject({
      schema: "nido.page-document.v1",
      pageId: nest.pageIds[path],
      revision: createHash("sha256").update(bytes).digest("hex"),
      metadata: { role: "resource", issues: [] },
    });
    expect(text.slice(document.frontmatter!.start, document.frontmatter!.end)).toEndWith("\n---");
    expect(document.text).toBe(text);
    expect(JSON.stringify({ ...document, text: "" })).not.toContain("nido.page.v1");
  });

  test("maps every block of the syntax tour, with keys in document order", async () => {
    const document = await read("resources/syntax-tour/page.md");
    expect(outline(document.blocks)).toEqual([
      "paragraph",
      "heading",
      { list: ["list-item", "list-item", "list-item"] },
      { callout: ["paragraph"] },
      { "colon-fence": ["paragraph"] },
      "opaque",
      { callout: ["paragraph"] },
      "code",
    ]);
    const list = document.blocks[2]!;
    expect([list.key, list.children[1]!.key]).toEqual(["b2", "b2.1"]);
    expect(dataOf(document.blocks[4], "colon-fence")).toEqual({
      type: "colon-fence",
      name: "recipe",
      argument: "Pancakes",
    });
    expect(dataOf(document.blocks[7], "code")).toEqual({
      type: "code",
      lang: "ts",
      text: "const answer = 42;",
    });
    expect(dataOf(document.blocks[6], "callout")).toMatchObject({ kind: "note", title: [] });
  });

  test("resolves links inside list items, and hides a nido: title", async () => {
    const tour = await read("resources/syntax-tour");
    const items = tour.blocks[2]!.children.map((item) => dataOf(item, "list-item").inline);
    expect(items[0]![1]).toMatchObject({
      type: "link",
      title: null,
      link: { kind: "item", path: "areas/health", id: nest.pageIds["areas/health"] },
    });
    expect(items[1]!.filter((inline) => inline.type === "wiki-link")).toMatchObject([
      { target: "health", link: { kind: "item", path: "areas/health" } },
      { target: "notes", link: { kind: "broken", reason: "ambiguous" } },
    ]);
    expect(items[2]![1]).toMatchObject({
      link: { kind: "fragment", fragment: { kind: "heading", anchor: "goals" } },
    });
  });

  test("gives headings GitHub's anchors, numbering repeats", async () => {
    const document = await readSource(
      "anchors.md",
      "# Intro\n\n## Intro\n\n> ## Intro\n\n## `Code` and **bold** 😀\n\n## Café, déjà vu!\n",
    );
    const anchors = [0, 1, 3, 4].map((index) => dataOf(document.blocks[index], "heading").anchor);
    const quoted = dataOf(document.blocks[2]!.children[0], "heading").anchor;
    expect([...anchors.slice(0, 2), quoted, ...anchors.slice(2)]).toEqual([
      "intro",
      "intro-1",
      "intro-2",
      "code-and-bold-",
      "café-déjà-vu",
    ]);
  });

  test("shows HTML, other syntax and an unclosed fence as their source, with the reason", async () => {
    const source = [
      `<!-- nido:block-id=${BLOCK_ID} -->\n<div>raw</div>`,
      "[^1]: A footnote.",
      "::::{open}\nNever closed [[health]].\n",
    ].join("\n\n");
    const document = await readSource("opaque.md", source);
    expect(document.blocks.map((block) => block.data)).toEqual([
      {
        type: "opaque",
        reason: "html",
        source: "<div>raw</div>",
        kind: { type: "html" },
        text: "<div>raw</div>",
      },
      {
        type: "opaque",
        reason: "unsupported-syntax",
        source: "[^1]: A footnote.",
        kind: { type: "footnote" },
        text: "[^1]: A footnote.",
      },
      {
        type: "opaque",
        reason: "malformed-fence",
        source: "::::{open}\nNever closed [[health]].",
        kind: { type: "broken-fence", name: "open" },
        text: "::::{open}\nNever closed [[health]].",
      },
    ]);
    expect(document.blocks[0]!.id).toBe(BLOCK_ID);
    expect(document.blocks[2]!.children).toEqual([]);
  });

  test("shows a closed colon fence as a block with its name, argument and content", async () => {
    const source = [
      ":::{recipe} Pancakes\nSee [[health]].\n:::",
      "::::{outer}\n:::{custom}\nInside.\n:::\n::::",
    ].join("\n\n");
    const document = await readSource("fences.md", source);
    expect(document.blocks.map((block) => block.data)).toEqual([
      { type: "colon-fence", name: "recipe", argument: "Pancakes" },
      { type: "colon-fence", name: "outer", argument: null },
    ]);
    expect(outline(document.blocks)).toEqual([
      { "colon-fence": ["paragraph"] },
      { "colon-fence": [{ "colon-fence": ["paragraph"] }] },
    ]);
    // Links inside a fence resolve like anywhere else.
    const inline = dataOf(document.blocks[0]!.children[0], "paragraph").inline;
    expect(inline.find((item) => item.type === "wiki-link")).toMatchObject({
      link: { kind: "item", path: "areas/health" },
    });
  });

  test("a colon fence named after a callout kind is a callout, its argument the title", async () => {
    const source = ":::{Warning} Read first\nCareful.\n:::\n\n:::{tip}\nPlain.\n:::\n";
    const document = await readSource("callout-fences.md", source);
    const [warning, tip] = document.blocks;
    expect(dataOf(warning, "callout")).toMatchObject({
      kind: "warning",
      title: [{ type: "text", value: "Read first" }],
    });
    const title = dataOf(warning, "callout").title[0]!;
    expect(source.slice(title.range.start, title.range.end)).toBe("Read first");
    expect(dataOf(tip, "callout")).toMatchObject({ kind: "tip", title: [] });
    expect(outline(document.blocks)).toEqual([
      { callout: ["paragraph"] },
      { callout: ["paragraph"] },
    ]);
  });

  test("a fence's MyST options configure it and aren't shown as content", async () => {
    const source = [
      ":::{nido} collection\n:id: 019a4b2e-0000-7000-8000-0000000000b1\n:view: table\n:::",
      "::::{nido} collection\n---\nid: 019a4b2e-0000-7000-8000-0000000000b2\nview: table\n---\n\n## Active projects\n::::",
    ].join("\n\n");
    const document = await readSource("options.md", source);
    expect(outline(document.blocks)).toEqual(["colon-fence", { "colon-fence": ["heading"] }]);
    expect(dataOf(document.blocks[1]!.children[0], "heading").anchor).toBe("active-projects");
  });

  test("option lines run straight into the text stay as written", async () => {
    const source = ":::{recipe}\n:class: dropdown\nBody text\n:::\n";
    const [paragraph] = (await readSource("inline-options.md", source)).blocks[0]!.children;
    const { range } = paragraph!;
    expect(source.slice(range.start, range.end)).toBe(":class: dropdown\nBody text");
  });

  test("a fence starting with a rule keeps its content: a YAML block has no blank line", async () => {
    const source = ":::{recipe}\n---\nIntro.\n\nMore.\n\n---\n\nAfter\n:::\n";
    const document = await readSource("rules.md", source);
    expect(outline(document.blocks)).toEqual([
      {
        "colon-fence": ["thematic-break", "paragraph", "paragraph", "thematic-break", "paragraph"],
      },
    ]);
  });

  test("options after a list marker, and YAML options with nested values", async () => {
    const sources = [
      "- :::{recipe}\n  :class: x\n\n  Body\n  :::\n",
      `- item\n\n  <!-- nido:block-id=${BLOCK_ID} -->\n  :::{recipe}\n  :class: x\n\n  Body\n  :::\n`,
      "  :::{recipe}\n:class: x\n\nBody\n  :::\n",
      ':::{recipe}\n---\nfigure:\n  width: 50%\ntags:\n  - a\n"key": v\n---\nBody\n:::\n',
    ];
    for (const [index, source] of sources.entries()) {
      const [first] = (await readSource(`more-options-${index}.md`, source)).blocks;
      const item = first!.data.type === "list" ? first!.children[0]! : first!;
      const fence = item.children.find((child) => child.data.type === "colon-fence") ?? item;
      expect(outline([fence])).toEqual([{ "colon-fence": ["paragraph"] }]);
    }
  });

  test("a long fence body after a rule reads in linear time", async () => {
    const lines = Array.from({ length: 2_000 }, (_, index) => `  line ${index}`);
    const source = `- :::{note}\n  ---\n${lines.join("\n")}\n  :::\n`;
    const started = performance.now();
    await readSource("long-fence.md", source);
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  test("only option-shaped lines at the fence's indent are options", async () => {
    const kept = [
      // An indented code block, a rule over a heading, and options inside a quote.
      ":::{recipe}\n    :code: x\n\nBody\n:::\n",
      ":::{recipe}\n---\nSection title\n---\n\nBody\n:::\n",
      ":::{recipe}\n---\n- flour\n- eggs\n---\nMix well.\n:::\n",
      ":::{recipe}\n---\n# Steps\n---\nMix well.\n:::\n",
      ":::{recipe}\n---\nhttps://example.com/bread\n---\nMix well.\n:::\n",
      "> :::{recipe}\n> :class: x\n>\n> Body\n> :::\n",
    ];
    for (const [index, source] of kept.entries()) {
      const [first] = (await readSource(`kept-${index}.md`, source)).blocks;
      const fence = first!.data.type === "quote" ? first!.children[0]! : first!;
      expect(fence.data.type).toBe("colon-fence");
      expect(fence.children.length).toBeGreaterThan(1);
    }
  });

  test("indented option lines are options too", async () => {
    const source = "  :::{recipe}\n  :class: x\n\n  Body text\n  :::\n";
    expect(outline((await readSource("indented.md", source)).blocks)).toEqual([
      { "colon-fence": ["paragraph"] },
    ]);
  });

  test("a callout fence's title points at its own text, not the name", async () => {
    const source = ":::{note} no\nBody\n:::\n";
    const title = dataOf((await readSource("title.md", source)).blocks[0], "callout").title[0]!;
    expect(title.range).toEqual({ start: 10, end: 12 });
  });

  test("a fence whose body is code or data shows as its source, its links unresolved", async () => {
    const source = ":::{mermaid}\ngraph TD\n  A --> B [x](missing.md)\n:::\n";
    const document = await readSource("mermaid.md", source);
    expect(document.blocks.map((block) => block.data)).toEqual([
      {
        type: "opaque",
        reason: "unsupported-syntax",
        source: source.trimEnd(),
        kind: { type: "fence", name: "mermaid" },
        text: "graph TD\n  A --> B [x](missing.md)",
      },
    ]);
  });

  test("reads block IDs and never writes one", async () => {
    const source = `<!-- nido:block-id=${BLOCK_ID} -->\n# Kept\n\nNo ID here.\n`;
    const document = await readSource("ids.md", source);
    expect(document.blocks.map((block) => block.id)).toEqual([BLOCK_ID, null]);
    expect(await readFile(join(nest.path, "inbox", "ids.md"), "utf8")).toBe(source);
  });

  test("gives UTF-8 byte ranges, counting emoji, CJK and a BOM", async () => {
    const text = "# 😀 Hi\r\n\n漢字 and ☕\n\n- 🎉 item\n";
    const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text)]);
    const document = await readSource("bytes.md", bytes);
    const blocks = [document.blocks[0]!, document.blocks[1]!, document.blocks[2]!.children[0]!];
    for (const block of blocks) {
      const { start, end } = block.byteRange;
      expect(bytes.subarray(start, end).toString("utf8")).toBe(
        text.slice(block.range.start, block.range.end),
      );
    }
    expect(blocks[1]!.byteRange.start).toBe(3 + Buffer.byteLength("# 😀 Hi\r\n\n"));
  });

  test("reports invalid metadata, and reads a file without frontmatter", async () => {
    const broken = await read("resources/broken-metadata");
    expect(broken.pageId).toBeNull();
    expect(broken.metadata.issues).toMatchObject([{ code: "invalid-page-metadata" }]);
    expect(outline(broken.blocks)).toEqual([]);

    // The sample has no body, so this one checks that a body still reads.
    const withBody = await readSource("broken.md", `${BROKEN_PAGE}\nStill read.\n`);
    expect(withBody.metadata.issues).toMatchObject([{ code: "invalid-page-metadata" }]);
    expect(outline(withBody.blocks)).toEqual(["paragraph"]);

    const plain = await read("inbox/quick-note.md");
    expect(plain).toMatchObject({ pageId: null, frontmatter: null, metadata: { issues: [] } });
    expect(outline(plain.blocks)).toEqual(["paragraph"]);
  });

  test("gives the file's text and BOM, which give back its bytes and revision", async () => {
    const source = "# Title\r\n\r\nCafé 🙂\r\n";
    const bom = new Uint8Array([0xef, 0xbb, 0xbf]);
    for (const bytes of [Buffer.from(source), Buffer.concat([bom, Buffer.from(source)])]) {
      const document = await readSource("text.md", bytes);
      expect(document).toMatchObject({
        text: source,
        bom: bytes.length > Buffer.byteLength(source),
      });
      const back = Buffer.concat([
        document.bom ? bom : new Uint8Array(),
        Buffer.from(document.text),
      ]);
      expect(back).toEqual(bytes);
      expect(sha256(back)).toBe(document.revision);
    }
  });

  test("answers unchanged for the revision the reader has, else the document", async () => {
    const path = "resources/syntax-tour";
    const { revision } = await read(path);
    // The same revision is answered without parsing the file.
    const parser = {
      parse: () => {
        throw new Error("parsed");
      },
    };
    const unparsed = { ...(await options()), parser };
    expect(await readPageDocumentUnless(nest.path, path, revision, unparsed)).toEqual({
      schema: "nido.page-document.v1",
      unchanged: true,
      revision,
    });
    const other = await readPageDocumentUnless(nest.path, path, "0".repeat(64), await options());
    expect(other).toMatchObject({ revision, blocks: expect.any(Array) });
  });

  test("says Nido may write a Page, but not one inside .nido or .git", async () => {
    expect((await read("resources/syntax-tour")).writable).toBe(true);
    for (const folder of [".nido", ".git"]) {
      await mkdir(join(nest.path, folder), { recursive: true });
      await writeFile(join(nest.path, folder, "notes.md"), "# Notes\n");
      expect((await read(`${folder}/notes.md`)).writable, folder).toBe(false);
    }
  });

  test("refuses what isn't a Page", async () => {
    await expect(read("resources/samples/notes.txt")).rejects.toBeInstanceOf(ContentReadError);
    await expect(read("inbox")).rejects.toBeInstanceOf(ContentReadError);
    await expect(readSource("binary.md", new Uint8Array([0x23, 0x00]))).rejects.toBeInstanceOf(
      ContentReadError,
    );
    await expect(readSource("latin1.md", new Uint8Array([0x23, 0x20, 0xe9]))).rejects.toThrow(
      "Page is not UTF-8 text",
    );
  });
});

type ShownLink = { range: SourceRange; link: LinkTarget };

/** Each link, image and wiki link a document shows, in the order it gives them. */
function documentLinks(document: PageDocument): ShownLink[] {
  const links: ShownLink[] = [];
  const visit = (value: unknown) => {
    if (Array.isArray(value)) value.forEach(visit);
    else if (typeof value === "object" && value !== null) {
      if ("link" in value && "range" in value && "type" in value) {
        const { type, range, link } = value;
        if (type === "link" || type === "image" || type === "wiki-link")
          links.push({ range: rangeOf(range), link: targetOf(link) });
      }
      Object.values(value).forEach(visit);
    }
  };
  visit(document.blocks);
  return links;
}

function rangeOf(value: unknown): SourceRange {
  if (typeof value !== "object" || value === null || !("start" in value) || !("end" in value))
    throw new Error("Expected a source range");
  const { start, end } = value;
  if (typeof start !== "number" || typeof end !== "number") throw new Error("Expected offsets");
  return { start, end };
}

function targetOf(value: unknown): LinkTarget {
  if (typeof value !== "object" || value === null || !("kind" in value))
    throw new Error("Expected a link target");
  return JSON.parse(JSON.stringify(value));
}

async function links(path: string): Promise<PageLinks> {
  return readPageLinks(nest.path, path, await options());
}

async function linksOf(name: string, source: string): Promise<PageLinks> {
  await writeFile(join(nest.path, "inbox", name), source);
  return links(`inbox/${name}`);
}

const targets = (page: PageLinks) => page.links.map(({ link }) => link);

describe("reading a Page's links", () => {
  test("gives each link at the document's range, resolved as the document resolves it", async () => {
    const source = [
      "---",
      "title: Every link",
      "---",
      "",
      "# Every link",
      "",
      "[Health](../areas/health/page.md) and [[health]], [[notes]] and [[nowhere]].",
      "",
      "![A picture](../resources/samples/notes.txt) [Away](https://example.com) [Up](#every-link)",
      "",
      "> - [Bad](javascript:alert(1)) **[strong](../outside.md)**",
      "",
      "| Where | Link |",
      "| --- | --- |",
      "| cell | [Health](../areas/health/page.md) |",
      "",
    ].join("\n");
    await writeFile(join(nest.path, "inbox", "every-link.md"), source);
    for (const path of ["inbox/every-link.md", "resources/syntax-tour"]) {
      const document = await read(path);
      const page = await links(path);
      expect(page.schema, path).toBe("nido.page-links.v1");
      expect(page.revision, path).toBe(document.revision);
      expect(page.links, path).toEqual(documentLinks(document));
    }
    expect(new Set(targets(await links("inbox/every-link.md")).map(({ kind }) => kind))).toEqual(
      new Set(["item", "broken", "external", "fragment"]),
    );
  });

  test("a missing target reads as found once it's made, and as missing once it's gone", async () => {
    const source = "[Later](later.md) and [[later]]\n";
    expect(targets(await linksOf("waits.md", source))).toMatchObject([
      { kind: "broken", reason: "not-found" },
      { kind: "broken", reason: "not-found" },
    ]);
    await writeFile(join(nest.path, "inbox", "later.md"), "# Later\n");
    expect(targets(await links("inbox/waits.md"))).toMatchObject([
      { kind: "item", path: "inbox/later.md" },
      { kind: "item", path: "inbox/later.md" },
    ]);
    await rm(join(nest.path, "inbox", "later.md"));
    expect(targets(await links("inbox/waits.md"))).toMatchObject([
      { kind: "broken", reason: "not-found" },
      { kind: "broken", reason: "not-found" },
    ]);
  });

  test("a Page renamed or moved is still found by its ID", async () => {
    const id = nest.pageIds["areas/health"];
    const before = targets(await links("resources/syntax-tour"))[0];
    expect(before).toMatchObject({ kind: "item", path: "areas/health", id });
    await rename(join(nest.path, "areas/health"), join(nest.path, "resources/fitness"));
    try {
      expect(targets(await links("resources/syntax-tour"))[0]).toMatchObject({
        kind: "item",
        path: "resources/fitness",
        id,
      });
    } finally {
      await rename(join(nest.path, "resources/fitness"), join(nest.path, "areas/health"));
    }
  });

  test("a Page without links has none", async () => {
    expect(await linksOf("plain.md", "# Plain\n\nNo links here.\n")).toMatchObject({ links: [] });
  });

  test("refuses what the document refuses, the same way", async () => {
    await writeFile(join(nest.path, "inbox", "latin1.md"), new Uint8Array([0x23, 0x20, 0xe9]));
    for (const path of [
      "resources/samples/notes.txt",
      "inbox",
      "../outside.md",
      "inbox/latin1.md",
    ]) {
      const refusal = await read(path).catch((error: unknown) => error);
      expect(refusal, path).toBeInstanceOf(Error);
      await expect(links(path), path).rejects.toEqual(refusal);
    }
  });

  test("reads a Page of 2,000 links", async () => {
    const lines = Array.from({ length: 2000 }, (_, n) => `- [Link ${n}](../areas/health/page.md)`);
    const page = await linksOf("many.md", `# Many\n\n${lines.join("\n")}\n`);
    expect(page.links).toHaveLength(2000);
    expect(page.links).toEqual(documentLinks(await read("inbox/many.md")));
  });
});
