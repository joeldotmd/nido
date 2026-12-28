import { afterEach, expect, it } from "vitest";
import { shownMatches, wordsAround } from "./shown-matches";

afterEach(() => document.body.replaceChildren());

/** Return the visible text in `html` for each match of `words` in `text`. */
function marked(html: string, text: string, words: string) {
  const row = document.createElement("div");
  row.innerHTML = html;
  document.body.append(row);
  const { shown, spans } = shownMatches(row, { kind: "reply-text", text }, words);
  return spans.map((span) => span && shown.slice(span.from, span.to));
}

it("ignores case, accents, and bold markup inside a word", () => {
  expect(marked("<p>The Up<strong>load</strong> fix</p>", "The Up**load** fix", "upload")).toEqual([
    "Upload",
  ]);
  expect(marked("<p>A <em>Café</em> and a cafe</p>", "A *Café* and a cafe", "CAFE")).toEqual([
    "Café",
    "cafe",
  ]);
  expect(marked("<p>the <b>upload</b> fix</p>", "the **upload** fix", "upload")).toEqual([
    "upload",
  ]);
});

it("maps address matches to link text and keeps other matches in order", () => {
  const html =
    '<p>See the <a href="https://example.org/upload">upload guide</a>.</p><p>Then upload it.</p>';
  const text = "See the [upload guide](https://example.org/upload).\n\nThen upload it.";
  expect(marked(html, text, "upload")).toEqual(["upload", "upload guide", "upload"]);
  const two =
    '<p><a href="https://a.org/one">One</a> and <a href="https://a.org/caf%C3%A9">Two</a></p>';
  expect(marked(two, "[One](https://a.org/one) and [Two](https://a.org/café)", "cafe")).toEqual([
    "Two",
  ]);
});

it("returns null for a match the row hides", () => {
  expect(marked("<pre><code>first</code></pre>", "```\nfirst\nlast\n```", "last")).toEqual([null]);
});

it("keeps paragraphs separate and skips code block buttons", () => {
  expect(marked("<p>up</p><p>load</p>", "up\n\nload", "upload")).toEqual([]);
  const code = "<pre><button>Copy</button><code>copy a b</code></pre>";
  expect(marked(code, "```\ncopy a b\n```", "copy")).toEqual(["copy"]);
});

it("marks a phrase that spans bold text, inline code, a link, and a line break", () => {
  const html =
    '<p>Open the <code>settings.json</code> file,\nthen <strong>press Save</strong> in the <a href="https://example.org/a">app</a> twice.</p>';
  const text =
    "Open the `settings.json` file,\nthen **press Save** in the [app](https://example.org/a) twice.";
  expect(marked(html, text, "the settings.json file, then press")).toEqual([
    "the settings.json file, then press",
  ]);
  expect(marked(html, text, "save in the app twice")).toEqual(["Save in the app twice"]);
});

it("marks the correct link when a similar bare address comes first", () => {
  const html =
    '<p><a href="https://example.org/harbor">https://example.org/harbor</a> or the <a href="https://example.org/harbor/2">map</a></p>';
  const text = "https://example.org/harbor or the [map](https://example.org/harbor/2)";
  expect(marked(html, text, "harbor")).toEqual(["harbor", "map"]);
});

it("pairs all 600 visible matches around one hidden match", () => {
  const lines = Array.from({ length: 600 }, (_, at) => `upload number ${at}`);
  const text = [...lines.slice(0, 300), "upload hidden", ...lines.slice(300)].join("\n\n");
  const html = lines.map((line) => `<p>${line}</p>`).join("");
  const spans = marked(html, text, "upload");
  expect(spans).toHaveLength(601);
  expect(spans.filter((span) => span === null)).toHaveLength(1);
  // Matches 300 and 301 have identical context, so either can remain unpaired.
  expect([300, 301]).toContain(spans.indexOf(null));
});

it("gives screen readers one line of whole words around a match", () => {
  const text = `${"before ".repeat(20)}the\nharbor ${"after ".repeat(20)}`;
  const from = text.indexOf("harbor");
  const words = wordsAround(text, { from, to: from + 6 });
  expect(words).toMatch(/^before (before )+the harbor (after )+after$/);
  expect(words.length).toBeLessThan(130);
  expect(wordsAround("harbor", { from: 0, to: 6 })).toBe("harbor");
});
