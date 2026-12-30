import { describe, expect, test } from "bun:test";
import { rowMatches, rowWords } from "./reply-words";

const reply = (text: string) => ({ kind: "reply-text", text });
const words = (text: string) => rowWords(reply(text)).text;
const found = (text: string, query: string) =>
  rowMatches(reply(text), query).map(({ from, to }) => text.slice(from, to));

describe("searchable chat text", () => {
  test.each([
    [
      "Open the `settings.json` file, then **press Save** twice.",
      "Open the settings.json file, then press Save twice.",
    ],
    ["***Both*** and *one* and __two__ and ~~gone~~", "Both and one and two and gone"],
    ["**bold *and italic* text**", "bold and italic text"],
    [
      "Read the [upload **guide**](https://example.org/a_(b)) for more",
      "Read the upload guide for more",
    ],
    [
      "![a chart](https://example.org/x.png) and <https://example.org>",
      "a chart and https://example.org",
    ],
    [
      "2 * 3 * 4, snake_case_name, `a * b * c` and \\*stars\\*",
      "2 * 3 * 4, snake_case_name, a * b * c and *stars*",
    ],
    ["an open ** sign and a ` tick", "an open ** sign and a ` tick"],
    ["first line\nsecond line", "first line second line"],
    ["> a quote\n> goes on", "> a quote goes on"],
    ["a break  \nstays", "a break  \nstays"],
    ["- one\n- *two*\n\nthree", "- one\n- two\n\nthree"],
    ["*one\n\ntwo*", "*one\n\ntwo*"],
    ["```ts\na **b** `c`\n```\n**d**", "```ts\na **b** `c`\n```\nd"],
    ["| `a` | b |\n| --- | --- |\n| **c** | d |", "| a | b |\n| --- | --- |\n| c | d |"],
  ])("%j", (markdown, shown) => {
    expect(words(markdown)).toBe(shown);
  });

  test("keeps your messages as typed", () => {
    expect(rowWords({ kind: "message", text: "**as\ntyped**" }).text).toBe("**as\ntyped**");
  });

  test("processes long replies with unmatched Markdown markers in under 4s", () => {
    const started = performance.now();
    for (const sign of ["*a ", "_a ", "`a ``b ", "[a ", "](a ", "<https://a ", "a\n"]) {
      words(sign.repeat(60_000));
    }
    expect(performance.now() - started).toBeLessThan(4_000);
  });
});

test("maps phrases across formatting back to the original Markdown", () => {
  const text = "Open the `settings.json` file, then **press Save** twice.";
  expect(found(text, "the settings.json file")).toEqual(["the `settings.json` file"]);
  expect(found(text, "then press save twice")).toEqual(["then **press Save** twice"]);
  expect(found("a **b** c", "b")).toEqual(["b"]);
});

test("finds addresses in plain text and autolinks but skips hidden link destinations", () => {
  const text = "See the [upload guide](https://example.org/upload) before the upload.";
  expect(found(text, "upload")).toEqual(["upload", "upload"]);
  expect(found(text, "example.org")).toEqual([]);
  expect(found("Open https://example.org or <https://example.org>.", "example.org")).toEqual([
    "example.org",
    "example.org",
  ]);
});
