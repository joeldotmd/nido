import { KEPT_CHARACTERS, keptCharacters, ReplyText, resetKeptReplies } from "@nido/chats/screens";
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

afterEach(() => {
  cleanup();
  resetKeptReplies();
});

const reply = [
  "# Fixed",
  "The [redirect](https://example.com/a) keeps its **query**.",
  "- One\n- Two\n  - Three",
  "| Route | Before |\n| --- | --- |\n| /sign-in | 404 |",
  "![A chart](https://example.com/chart.png) and ![A photo](/v1/photo.png)",
  "<b>Bold</b> <script>alert(1)</script>",
].join("\n\n");

/** Ignore generated IDs because they change between renders. */
const html = (text: string) => {
  const { container } = render(<ReplyText text={text} />);
  const drawn = container.innerHTML.replaceAll(/ id="[^"]*"/g, "");
  cleanup();
  return drawn;
};

it("renders the same HTML on the second and third use of a reply", () => {
  const first = html(reply);
  expect(first).toContain("404");
  expect(first).not.toContain("<script");
  expect(first).not.toContain('src="https://example.com');
  expect(keptCharacters()).toBeGreaterThan(reply.length);
  expect(html(reply)).toBe(first);
  expect(html(reply)).toBe(first);
});

it("doesn't cache a reply while it's being written", () => {
  render(<ReplyText text={reply} streaming />);
  expect(keptCharacters()).toBe(0);
});

it("doesn't cache replies with footnotes or HTML IDs", () => {
  const notes = "One[^1] and two[^2].\n\n[^1]: First\n[^2]: Second";
  html(notes);
  html('<a id="top">Top</a>');
  expect(keptCharacters()).toBe(0);
});

it("respects the character limit and skips oversized entries", () => {
  // A single block shares its cache key with the whole reply.
  const text = (index: number) => `${index} ${"a".repeat(9_990)}`;
  for (let index = 0; index < 60; index++) {
    html(text(index));
    expect(keptCharacters()).toBeLessThanOrEqual(KEPT_CHARACTERS);
  }
  const before = keptCharacters();
  expect(before).toBeGreaterThan(KEPT_CHARACTERS * 0.9);
  html("b".repeat(KEPT_CHARACTERS));
  expect(keptCharacters()).toBe(before);
});
