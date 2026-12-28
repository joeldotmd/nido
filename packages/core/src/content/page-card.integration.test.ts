import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { runCollectionView } from "./fields/collection-run.js";
import { cardOfPage } from "./page-card.js";

let nest = "";

const TRIPS = `---
nido:
  schema: nido.page.v1
  collection:
    fields:
      season: {type: text}
    views:
      - {name: Gallery, layout: gallery, show: [season]}
      - {name: Summer, layout: gallery, filter: {all: [{field: season, is: Summer}]}}
      - {name: Plain, layout: gallery, picture: false}
      - {name: All, layout: table}
---
`;

const FILES: Record<string, string> = {
  "Trips/page.md": TRIPS,
  "Trips/lake/page.md": "---\ntitle: Lake\nseason: Summer\n---\nA walk.\n\n![The lake](lake.jpg)\n",
  "Trips/lake/lake.jpg": "jpg",
  "Trips/lisbon.md": "---\ntitle: Lisbon\n---\n# Lisbon\n\nTake the *early* flight.\nTram 28.\n",
  "Trips/train.md": "---\ntitle: Train\n---\n",
  "Trips/broken.md": "---\nseason: [unclosed\n---\nNot read.\n",
  "Trips/bare.md": "No frontmatter.\n",
  "pictures/top.png": "png",
  "pictures/drawing.SVG": "<svg/>",
  "pictures/clip.mp4": "mp4",
  "pictures/folder.png/inside.txt": "a folder named like a picture",
};

beforeAll(async () => {
  nest = await mkdtemp(join(tmpdir(), "nido-page-card-"));
  for (const [path, text] of Object.entries(FILES)) {
    await mkdir(dirname(join(nest, path)), { recursive: true });
    await writeFile(join(nest, path), text);
  }
  await symlink(tmpdir(), join(nest, "pictures/away"));
});

afterAll(async () => {
  await rm(nest, { recursive: true, force: true });
});

/** The card of a page at `Trips/note.md` titled Note, with `body` as its text. */
const card = (body: string, title = "Note") =>
  cardOfPage(nest, "Trips/note.md", body, title, { idMap: new Map(), fs: nodeFileSystem });
const picture = async (body: string) => (await card(body)).picture;
const words = async (body: string, title?: string) => (await card(body, title)).text;

describe("a card's picture", () => {
  test("is the first in the page's text, by its path in the Nest", async () => {
    expect(await card("Text.\n\n![A](/pictures/top.png) ![B](lake/lake.jpg)\n")).toEqual({
      picture: "pictures/top.png",
      text: null,
    });
    expect(await picture("![](../pictures/drawing.SVG)")).toBe("pictures/drawing.SVG");
    expect(await picture("- one\n  > [![A](lake/lake.jpg)](https://example.com)")).toBe(
      "Trips/lake/lake.jpg",
    );
  });

  test("passes over one from the web, one that's missing, and what isn't a picture", async () => {
    const others = [
      "https://example.com/a.png",
      "gone.png",
      "../../outside.png",
      "/pictures/clip.mp4",
      "/pictures/folder.png",
      "lisbon.md",
      "data:image/png;base64,AAAA",
    ].map((src) => `![](${src})`);
    expect(await picture(others.join("\n\n"))).toBeNull();
    expect(await picture([...others, "![](lake/lake.jpg)"].join("\n\n"))).toBe(
      "Trips/lake/lake.jpg",
    );
  });

  test("isn't one written in code or HTML, which the page shows as its source", async () => {
    const image = "![](lake/lake.jpg)";
    expect(await picture(`\`\`\`\n${image}\n\`\`\``)).toBeNull();
    expect(await picture(`\`${image}\``)).toBeNull();
    expect(await picture(`<div>\n${image}\n</div>`)).toBeNull();
    // The page parser also skips reference-style images.
    expect(await picture("![A][lake]\n\n[lake]: lake/lake.jpg")).toBeNull();
  });
});

test("a card is the same wherever the text it needs is in a long page", async () => {
  const image = "![](lake/lake.jpg)";
  // The code block fills the first section, so the parser has to read further to find preview text.
  const code = `\`\`\`\n${"run();\n\n".repeat(900)}\`\`\`\n\n`;
  expect(await card(`${code}Words.`)).toEqual({ picture: null, text: "Words." });
  expect(await picture(`${"Words.\n\n".repeat(900)}${image}`)).toBe("Trips/lake/lake.jpg");
  expect(await picture(`${code}${image}`)).toBe("Trips/lake/lake.jpg");
  // A fence that closes far below, and a code span over a line break near the cut.
  expect(await card(`:::{note} Title\n${"Words.\n\n".repeat(900)}${image}\n:::\n`)).toEqual({
    picture: "Trips/lake/lake.jpg",
    text: null,
  });
  for (let before = 1000; before < 1040; before += 1) {
    expect(await picture(`${"a".repeat(before)}\n\`one\n${image}\ntwo\` end\n`)).toBeNull();
  }
});

describe("a card's words", () => {
  test("are the page's text without its marks, on one line", async () => {
    expect(
      await words(
        [
          "A **bold** [link](x.md), `code` and [[Lake|the lake]].  ",
          "Next line",
          "",
          "- [ ] First",
          "- [ ]",
          "- Second<br>",
          "",
          "> [!NOTE] Heads up",
          "> Inside",
          "",
          "| A | B |",
          "| - | - |",
          "| 1 | 2 |",
        ].join("\n"),
      ),
    ).toBe("A bold link, code and the lake. Next line First Second Heads up Inside A B 1 2");
  });

  test("leave out code blocks, HTML, pictures and a colon fence's options", async () => {
    expect(
      await words(
        [
          "<!-- a note -->",
          "",
          "```js",
          "run();",
          "```",
          "",
          "![From the web](https://example.com/a.png)",
          "",
          "---",
          "",
          ":::{tip} Good to know",
          ":class: wide",
          "",
          "Read this.",
          ":::",
        ].join("\n"),
      ),
    ).toBe("Good to know Read this.");
    expect(await words("```\nonly code\n```")).toBeNull();
    expect(await words("\n")).toBeNull();
  });

  test("leave out an opening heading that repeats the title, and only that", async () => {
    expect(await words("# My  *trip*\n\nText.", "My trip")).toBe("Text.");
    expect(await words("# My trip", "My trip")).toBeNull();
    expect(await words("# Another\n\nText.", "My trip")).toBe("Another Text.");
    expect(await words("Text.\n\n# My trip", "My trip")).toBe("Text. My trip");
  });

  test("stop at 300 characters, never inside one", async () => {
    const read = await words("😀".repeat(400));
    expect(read).toBe("😀".repeat(300));
    expect(await words(`${"word ".repeat(59)}last, and more`)).toHaveLength(300);
  });
});

describe("a gallery's items", () => {
  const cards = async (view: string) => {
    const { run } = await runCollectionView(nest, "Trips", { view });
    return Object.fromEntries(run.items.map((item) => [item.name, item.card]));
  };

  test("each have a card, empty when the page has nothing to show or can't be read", async () => {
    expect(await cards("Gallery")).toEqual({
      lake: { picture: "Trips/lake/lake.jpg", text: null },
      "lisbon.md": { picture: null, text: "Take the early flight. Tram 28." },
      "train.md": { picture: null, text: null },
      // Its properties can't be read, but the page still shows its text.
      "broken.md": { picture: null, text: "Not read." },
      "bare.md": { picture: null, text: "No frontmatter." },
    });
  });

  test("have none in another layout, or with the view's pictures off", async () => {
    for (const view of ["Plain", "All"]) {
      expect(new Set(Object.values(await cards(view)))).toEqual(new Set([undefined]));
    }
  });

  test("are read past the frontmatter only for the items a gallery shows, up to 64 KiB", async () => {
    const long = `${"text\n".repeat(30_000)}\n![](lake/lake.jpg)\n`;
    await writeFile(join(nest, "Trips/long.md"), `---\nseason: Winter\n---\n${long}`);
    const read = new Map<string, number>();
    const fs = {
      ...nodeFileSystem,
      async *readByteChunks(path: string) {
        for await (const chunk of nodeFileSystem.readByteChunks!(path)) {
          read.set(path, (read.get(path) ?? 0) + 1);
          yield chunk;
        }
      },
    };
    const at = join(nest, "Trips/long.md");
    const times = async (view: string) => {
      read.clear();
      const { run } = await runCollectionView(nest, "Trips", { view, fs });
      return { item: run.items.find((each) => each.name === "long.md"), chunks: read.get(at) };
    };
    const all = (await times("All")).chunks;
    expect((await times("Summer")).chunks).toBe(all);
    const { item, chunks } = await times("Gallery");
    expect(chunks).toBeGreaterThan(all!);
    // The picture is past the first 64 KiB.
    expect(item?.card?.picture).toBeNull();
    expect(item?.card?.text).toStartWith("text text");
    await rm(at);
  });
});
