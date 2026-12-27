import { afterEach, expect, it } from "vitest";
import { shownMatches } from "./shown-matches";

afterEach(() => document.body.replaceChildren());

/** Return the visible text in `html` for each match of `words` in `text`. */
function marked(html: string, text: string, words: string) {
  const row = document.createElement("div");
  row.innerHTML = html;
  document.body.append(row);
  const { shown, spans } = shownMatches(row, text, words);
  return spans.map((span) => span && shown.slice(span.from, span.to));
}

it("ignores case and accents but skips words split by bold markup", () => {
  expect(marked("<p>The Up<strong>load</strong> fix</p>", "The Up**load** fix", "upload")).toEqual(
    [],
  );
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
