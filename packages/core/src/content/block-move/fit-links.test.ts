import { describe, expect, test } from "bun:test";
import type { LinkTarget } from "../content-contract.js";
import type { LinkReference } from "../link-reference.js";
import { posix } from "node:path";
import { mdastParser } from "../markdown/mdast-parser.js";
import { readDocument } from "../page-edit/start-document.js";
import { fitLinks, placesIn } from "./fit-links.js";
import { selectRun } from "./selected-run.js";
import { takeRun } from "./taken-run.js";

const parser = mdastParser;
const ITEMS = ["areas/health", "areas/photo.png", "trips/lisbon", "trips/lisbon/map.png"];

const item = (path: string): LinkTarget => ({
  kind: "item",
  nestId: "n",
  path,
  id: null,
  fragment: null,
});

/** Links as Nido finds them, for the few items above. */
async function resolve(file: string, link: LinkReference): Promise<LinkTarget> {
  const written = link.kind === "wiki" ? link.target : link.href;
  if (/^[a-z]+:/u.test(written)) return { kind: "external", href: written };
  const [path = "", anchor] = written.split("#");
  if (path === "") return { kind: "fragment", fragment: { kind: "heading", anchor: anchor! } };
  const near = posix.join(posix.dirname(file), path);
  if (ITEMS.includes(near)) return item(near);
  const named =
    link.kind === "wiki" &&
    ITEMS.find((each) => each === path || (!path.includes("/") && posix.basename(each) === path));
  return named ? item(named) : { kind: "broken", reason: "not-found", raw: written };
}

/** The first block of `text`, moved from `trips/lisbon/page.md` to `areas/plans/page.md`. */
async function fitted(text: string, toFile = "areas/plans/page.md") {
  const document = readDocument(text, parser);
  const run = takeRun(document, selectRun(document, { parent: null, from: 0, to: 1 })!);
  const { ids, anchors } = placesIn(run.text, parser);
  const along = new Map([...ids, ...anchors].map((place) => [place, place]));
  const from = { path: "trips/lisbon", file: "trips/lisbon/page.md" };
  const after = await fitLinks(run, from, toFile, { parser, resolve }, along);
  return [after.text, ...after.definitions.map((definition) => definition.text)];
}

describe("links in moved blocks", () => {
  test("adjusts relative links and images to reach the same targets", async () => {
    const text = "[h](../../areas/health#sleep) ![m](map.png) ![p](../../areas/photo.png)";
    expect(await fitted(`${text}\n`)).toEqual([
      "[h](../../areas/health#sleep) ![m](../../trips/lisbon/map.png) ![p](../../areas/photo.png)",
    ]);
    expect(await fitted(`${text}\n`, "areas/page.md")).toEqual([
      "[h](health#sleep) ![m](../trips/lisbon/map.png) ![p](photo.png)",
    ]);
  });

  test("leaves links unchanged when they already reach the right target", async () => {
    const text = "[[health]] <https://a.example> [top](/areas/health) [[areas/health]]";
    expect(await fitted(`${text}\n`)).toEqual([text]);
  });

  test("converts a folder-relative wiki link to a path from the Nest root", async () => {
    expect(await fitted("[[./map.png]]\n")).toEqual(["[[trips/lisbon/map.png]]"]);
  });

  test("preserves the path to a missing file after the move", async () => {
    expect(await fitted("[gone](gone.md)\n")).toEqual(["[gone](../../trips/lisbon/gone.md)"]);
  });

  test("points heading links back to the source unless the heading moves too", async () => {
    expect(await fitted("[plan](#plan) [[#Plan]]\n\n# Plan\n")).toEqual([
      "[plan](../../trips/lisbon#plan) [[trips/lisbon#Plan]]",
    ]);
    expect(await fitted("> # Plan\n>\n> [plan](#plan)\n")).toEqual([
      "> # Plan\n>\n> [plan](#plan)",
    ]);
  });

  test.each([
    [
      "a footnote in a callout",
      "> [!NOTE] T\n> Text[^1]\n>\n> [^1]: See [m](map.png)\n",
      "> [!NOTE] T\n> Text[^1]\n>\n> [^1]: See [m](../../trips/lisbon/map.png)",
    ],
    [
      "a link definition in a quote",
      '> Text [m] [n]\n>\n> [m]: map.png\n>\n> [n]:\n> <map.png> "N"\n',
      '> Text [m] [n]\n>\n> [m]: ../../trips/lisbon/map.png\n>\n> [n]:\n> <../../trips/lisbon/map.png> "N"',
    ],
    [
      "a footnote in a list item",
      "- Text[^1]\n\n  [^1]: See [m](map.png)\n",
      "- Text[^1]\n\n  [^1]: See [m](../../trips/lisbon/map.png)",
    ],
  ])("rewrites relative links in %s", async (_, text, expected) => {
    expect(await fitted(text)).toEqual([expected]);
  });

  test("leaves a link definition inside a code block unchanged", async () => {
    const text = "> ```\n> [m]: map.png\n> ```";
    expect(await fitted(`${text}\n`)).toEqual([text]);
  });

  test("removes quote markers from every line of a footnote moved out of a quote", async () => {
    const text = "Text[^1]\n\n> Quote\n>\n> [^1]: See [m](map.png)\n>     and more\n";
    expect(await fitted(text)).toEqual([
      "Text[^1]",
      "[^1]: See [m](../../trips/lisbon/map.png)\n    and more",
    ]);
  });

  test("rewrites links in 200 footnotes with a single parse", async () => {
    const numbers = Array.from({ length: 200 }, (_, index) => index + 1);
    const references = numbers.map((number) => `[^${number}]`).join(" ");
    const notes = numbers.map((number) => `[^${number}]: See [m](map.png).`);
    const document = readDocument([references, ...notes].join("\n\n"), parser);
    const run = takeRun(document, selectRun(document, { parent: null, from: 0, to: 1 })!);
    let parses = 0;
    const counting = {
      ...parser,
      parse: (text: string, start: number) => {
        parses += 1;
        return parser.parse(text, start);
      },
    };
    const from = { path: "trips/lisbon", file: "trips/lisbon/page.md" };
    const options = { parser: counting, resolve };
    const { definitions } = await fitLinks(run, from, "areas/plans/page.md", options, new Map());
    expect(parses).toBe(1);
    expect(definitions.map(({ text }) => text)).toEqual(
      numbers.map((number) => `[^${number}]: See [m](../../trips/lisbon/map.png).`),
    );
  });

  test("updates destinations in link definitions and footnotes", async () => {
    expect(await fitted('[a][a] [^n]\n\n[a]: map.png "Map"\n[^n]: See [m](map.png).\n')).toEqual([
      "[a][a] [^n]",
      '[a]: ../../trips/lisbon/map.png "Map"',
      "[^n]: See [m](../../trips/lisbon/map.png).",
    ]);
  });
});
