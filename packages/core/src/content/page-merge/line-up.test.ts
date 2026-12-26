import { describe, expect, spyOn, test } from "bun:test";
import * as diff from "diff";
import { lineUpPage, MAX_CHANGES } from "./line-up.js";

const page = (...blocks: string[]) => `${blocks.join("\n\n")}\n`;

describe("lining up two versions of a Page", () => {
  test("finds every piece unchanged in the same text", () => {
    const text = page("# Title", "- a\n- b", "Para");
    const { results, added } = lineUpPage(text, text);
    expect(results.map((result) => result.status)).toEqual(Array(4).fill("unchanged"));
    expect(added).toEqual([]);
  });

  test("among identical paragraphs, keeps the first and deletes the last", () => {
    // Either twin could be the one deleted outside. The lining up says the last one.
    expect(lineUpPage(page("Same", "Same"), page("Same")).results).toEqual([
      { status: "unchanged", current: 0, moved: false },
      { status: "deleted-outside", after: 0 },
    ]);
    expect(lineUpPage(page("Same", "Other", "Same"), page("Same", "Same")).results).toEqual([
      { status: "unchanged", current: 0, moved: false },
      { status: "deleted-outside", after: 0 },
      { status: "unchanged", current: 1, moved: false },
    ]);
  });

  test("finds a block moved far away unchanged and moved", () => {
    const middle = Array.from({ length: 30 }, (_, index) => `Paragraph ${index}`);
    const { results, added } = lineUpPage(
      page("Moved", ...middle, "End"),
      page(...middle, "End", "Moved"),
    );
    expect(results[0]).toEqual({ status: "unchanged", current: 31, moved: true });
    expect(results.slice(1).every((result) => result.status === "unchanged")).toBe(true);
    expect(results.slice(1).some((result) => "moved" in result && result.moved)).toBe(false);
    expect(added).toEqual([]);
  });

  test("finds items moved under another item unchanged, under another parent", () => {
    const start = page("- one\n  - a\n  - b\n- two");
    const current = page("- one\n  - a\n- two\n  - b");
    const { results, current: pieces } = lineUpPage(start, current);
    expect(results).toEqual([
      { status: "unchanged", current: 0, moved: false },
      { status: "unchanged", current: 1, moved: false },
      { status: "unchanged", current: 3, moved: true },
      { status: "unchanged", current: 2, moved: false },
    ]);
    expect(pieces[3]).toEqual(expect.objectContaining({ text: "- b", parent: 2 }));

    // Outdented, in the same order: only its parent changed.
    expect(lineUpPage(page("- one\n  - b\n- two"), page("- one\n- b\n- two")).results).toEqual([
      { status: "unchanged", current: 0, moved: false },
      { status: "unchanged", current: 1, moved: true },
      { status: "unchanged", current: 2, moved: false },
    ]);
  });

  test("finds an item moved out of its list into a quote moved", () => {
    const { results } = lineUpPage(page("- a\n- b", "> quote"), page("- a", "> quote\n> - b"));
    expect(results[1]).toEqual({ status: "unchanged", current: 2, moved: true });
  });

  test("finds a renumbered or re-indented item unchanged, in place", () => {
    const start = page("1. one\n2. two\n   - sub", "> 1. quoted");
    const current = page("7. one\n8. two\n     - sub", "> - quoted");
    expect(lineUpPage(start, current).results).toEqual([
      { status: "unchanged", current: 0, moved: false },
      { status: "unchanged", current: 1, moved: false },
      { status: "unchanged", current: 2, moved: false },
      { status: "unchanged", current: 3, moved: false },
    ]);
  });

  test("calls one piece replaced by one of its kind changed outside", () => {
    const { results, added } = lineUpPage(
      page("- a\n- b\n- c", "Para"),
      page("- A\n- b\n- c", "Para, edited"),
    );
    expect(results).toEqual([
      { status: "changed-outside", current: 0 },
      // Changing the first item doesn't make the list look rearranged.
      { status: "unchanged", current: 1, moved: false },
      { status: "unchanged", current: 2, moved: false },
      { status: "changed-outside", current: 3 },
    ]);
    expect(added).toEqual([]);
  });

  test("can't place pieces next to each other replaced by as many, but names each sure match", () => {
    // Each is most like the one in its place, and that one most like it: named, not "changed".
    const { results, added } = lineUpPage(
      page(
        "Top",
        "One is at eight.",
        "Two is at nine.",
        "- Buy red apples\n- Buy ripe pears",
        "End",
      ),
      page(
        "Top",
        "One is at six.",
        "Two is at noon.",
        "- Buy green apples\n- Buy hard pears",
        "End",
      ),
    );
    expect(results.slice(1, 5)).toEqual([
      { status: "cant-place", after: 0, current: [1, 2, 3, 4], inItsPlace: 1 },
      { status: "cant-place", after: 0, current: [1, 2, 3, 4], inItsPlace: 2 },
      { status: "cant-place", after: 0, current: [1, 2, 3, 4], inItsPlace: 3 },
      { status: "cant-place", after: 0, current: [1, 2, 3, 4], inItsPlace: 4 },
    ]);
    expect(added).toEqual([1, 2, 3, 4]);
  });

  test("weighs every word with a bound, and names each piece of a sure run", () => {
    const spy = spyOn(diff, "diffArrays");
    try {
      const { results } = lineUpPage(
        page("One is at eight in the hall.", "Two is at nine in the yard.", "Three is at five."),
        page("One is at six in the hall.", "Two is at noon in the yard.", "Three is at four."),
      );
      expect(results.map((result) => "inItsPlace" in result && result.inItsPlace)).toEqual([
        0, 1, 2,
      ]);
      // The first call lines up the whole text; each one after it weighs words, with a bound.
      const bounds = spy.mock.calls
        .slice(1)
        .map(([, , options]) =>
          typeof options === "object" && "maxEditLength" in options
            ? options.maxEditLength
            : undefined,
        );
      expect(bounds.length).toBeGreaterThan(0);
      for (const bound of bounds) expect(bound).toBeNumber();
    } finally {
      spy.mockRestore();
    }
  });

  test("matches edited paragraphs and list items even when new text appears beside them", () => {
    const start = page("Top", "One is at eight in the hall.", "End");
    for (const current of [
      page("Top", "Top note.", "One is at six in the hall.", "End"),
      page("Top", "One is at six in the hall.", "Below note.", "End"),
      page("Top", "# Plan", "Another line.", "One is at six in the hall.", "Below.", "End"),
    ]) {
      const { results, current: pieces } = lineUpPage(start, current);
      const result = results[1];
      if (result?.status !== "cant-place" || result.inItsPlace === undefined) {
        throw new Error(`not named in ${JSON.stringify(current)}: ${JSON.stringify(result)}`);
      }
      expect(pieces[result.inItsPlace]!.text).toBe("One is at six in the hall.");
    }
    const items = lineUpPage(
      "- Alpha stays.\n- One is at eight in the hall.\n- End.\n",
      "- Alpha stays.\n- New item.\n- One is at six in the hall.\n- End.\n",
    );
    expect(items.results[1]).toMatchObject({ status: "cant-place", inItsPlace: 2 });
  });

  test("leaves the stretch unmatched after a tie, a split, or a neighboring deletion", () => {
    const two = lineUpPage(
      page("Top", "One is at eight in the hall.", "End"),
      page("Top", "One is at six in the hall.", "One is at five in the hall.", "End"),
    );
    expect(two.results[1]).not.toHaveProperty("inItsPlace");
    // Neither part of the split sentence shares enough words with the original.
    const split = lineUpPage(
      page("Top", "One is at eight in the hall.", "End"),
      page("Top", "One is at six.", "In the hall.", "End"),
    );
    expect(split.results[1]).not.toHaveProperty("inItsPlace");
    // Deleting the neighboring paragraph leaves two originals and only one possible match.
    const gone = lineUpPage(
      page("Alpha stays here.", "One is at eight in the hall.", "End"),
      page("One is at six in the hall.", "End"),
    );
    expect(gone.results[0]).not.toHaveProperty("inItsPlace");
    expect(gone.results[1]).not.toHaveProperty("inItsPlace");
  });

  test("names no piece in a run where one of them isn't sure", () => {
    const { results } = lineUpPage(
      page("One is at eight in the hall.", "Two is at nine in the yard."),
      page("One is at six in the hall.", "Lunch moved, bring water."),
    );
    expect(results[0]).not.toHaveProperty("inItsPlace");
    expect(results[1]).not.toHaveProperty("inItsPlace");
  });

  test("names no piece where a line went and another came: the match isn't sure", () => {
    const { results } = lineUpPage(
      page("Call Anna about the budget on Monday.", "Call Ben about the budget on Tuesday."),
      page("Call Ben about the budget on Friday.", "Call Cara about the budget on Tuesday."),
    );
    expect(results[0]).not.toHaveProperty("inItsPlace");
    expect(results[1]).not.toHaveProperty("inItsPlace");
    // Too few words alike to be the same piece.
    const unlike = lineUpPage(page("One", "Two"), page("Three", "Four"));
    expect(unlike.results[0]).not.toHaveProperty("inItsPlace");
  });

  test("names no piece in its place when one is replaced by another kind, or past the limit", () => {
    const { results } = lineUpPage(
      page("Top", "One", "Two", "End"),
      page("Top", "1", "# 2", "End"),
    );
    expect(results[1]).not.toHaveProperty("inItsPlace");
    expect(results[2]).not.toHaveProperty("inItsPlace");
    const past = lineUpPage(page("One", "Two"), page("1", "2"), { maxChanges: 0 });
    expect(past.limitReached).toBe(true);
    expect(past.results[0]).not.toHaveProperty("inItsPlace");
    expect(past.results[1]).not.toHaveProperty("inItsPlace");
  });

  test("can't place a piece when another piece left the same place by moving away", () => {
    // M left between E and F too, so whether X became Y isn't certain.
    const { results } = lineUpPage(page("T", "X", "M", "E", "F"), page("T", "Y", "E", "M", "F"));
    expect(results[1]).toEqual({ status: "cant-place", after: 0, current: [1] });
    expect(results[2]).toEqual({ status: "unchanged", current: 3, moved: true });
  });

  test("keeps a child in place when its parent changed outside", () => {
    expect(lineUpPage(page("- one\n  - a"), page("- ONE\n  - a")).results).toEqual([
      { status: "changed-outside", current: 0 },
      { status: "unchanged", current: 1, moved: false },
    ]);
  });

  test("calls an item turned into a task, or back, changed outside", () => {
    for (const [from, to] of [
      ["- one", "- [ ] one"],
      ["- [x] one", "- one, edited"],
    ]) {
      const { results, added } = lineUpPage(page("Top", from!, "End"), page("Top", to!, "End"));
      expect(results[1]).toEqual({ status: "changed-outside", current: 1 });
      expect(added).toEqual([]);
    }
  });

  test("finds the items after a paragraph that split their list moved", () => {
    const { results } = lineUpPage(page("- a\n- b\n- c"), page("- a", "New", "- b\n- c"));
    expect(results).toEqual([
      { status: "unchanged", current: 0, moved: false },
      { status: "unchanged", current: 2, moved: true },
      { status: "unchanged", current: 3, moved: true },
    ]);
  });

  test("doesn't follow a list's first item that moved away to another list", () => {
    const { results } = lineUpPage(
      page("- a\n- b\n- c", "Para", "- x"),
      page("- b\n- c", "Para", "- x\n- a"),
    );
    expect(results).toEqual([
      { status: "unchanged", current: 4, moved: true },
      { status: "unchanged", current: 0, moved: false },
      { status: "unchanged", current: 1, moved: false },
      { status: "unchanged", current: 2, moved: false },
      { status: "unchanged", current: 3, moved: false },
    ]);
  });

  test("pairs identical pieces that moved in order", () => {
    const { results } = lineUpPage(
      page("Same", "Same", "A", "B", "C"),
      page("A", "B", "C", "Same", "Same"),
    );
    expect(results.slice(0, 2)).toEqual([
      { status: "unchanged", current: 3, moved: true },
      { status: "unchanged", current: 4, moved: true },
    ]);
  });

  test("past the most changes, finds identical pieces moved and places the rest after them", () => {
    expect(MAX_CHANGES).toBe(2000);
    const start = page("Kept", "One", "Middle", "Two", "End");
    const current = page("Kept", "One, edited", "Middle", "Two, edited", "End");
    const { results, added, limitReached } = lineUpPage(start, current, { maxChanges: 3 });
    expect(limitReached).toBe(true);
    // Each piece it can't place is after the nearest earlier piece found, not at the top.
    expect(results).toEqual([
      { status: "unchanged", current: 0, moved: true },
      { status: "cant-place", after: 0, current: [1, 3] },
      { status: "unchanged", current: 2, moved: true },
      { status: "cant-place", after: 2, current: [1, 3] },
      { status: "unchanged", current: 4, moved: true },
    ]);
    expect(added).toEqual([1, 3]);
    // Within the limit, the same pair is lined up place by place.
    const within = lineUpPage(start, current, { maxChanges: 4 });
    expect(within.limitReached).toBe(false);
    expect(within.results[0]).toEqual({ status: "unchanged", current: 0, moved: false });
  });

  test("past the most changes, a piece before every found one is at the top", () => {
    const { results, limitReached } = lineUpPage(page("Gone", "Kept"), page("New", "Kept"), {
      maxChanges: 1,
    });
    expect(limitReached).toBe(true);
    expect(results[0]).toEqual({ status: "cant-place", after: null, current: [0] });
  });

  test("can't place one piece replaced by one of another kind", () => {
    const { results, added } = lineUpPage(page("Top", "Para", "End"), page("Top", "# Para", "End"));
    expect(results[1]).toEqual({ status: "cant-place", after: 0, current: [1] });
    expect(added).toEqual([1]);
  });

  test("matches both edited paragraphs when a third paragraph is added", () => {
    const { results, added } = lineUpPage(
      page("Top", "One", "Two", "End"),
      page("Top", "One, edited", "Two, edited", "Three", "End"),
    );
    expect(results.slice(1, 3)).toEqual([
      { status: "cant-place", after: 0, current: [1, 2, 3], inItsPlace: 1 },
      { status: "cant-place", after: 0, current: [1, 2, 3], inItsPlace: 2 },
    ]);
    expect(added).toEqual([1, 2, 3]);
  });

  test("notes pieces only added, and pieces only deleted", () => {
    const added = lineUpPage(page("Top", "End"), page("New", "Top", "Also new", "End"));
    expect(added.results.map((result) => result.status)).toEqual(["unchanged", "unchanged"]);
    expect(added.added).toEqual([0, 2]);

    const deleted = lineUpPage(page("Gone", "Top", "Also gone", "End"), page("Top", "End"));
    expect(deleted.results).toEqual([
      { status: "deleted-outside", after: null },
      { status: "unchanged", current: 0, moved: false },
      { status: "deleted-outside", after: 0 },
      { status: "unchanged", current: 1, moved: false },
    ]);
    expect(deleted.added).toEqual([]);
  });

  test("finds every piece unchanged when only the frontmatter changed", () => {
    const body = page("# Title", "Para");
    const changed = lineUpPage(`---\ntags: [a]\n---\n${body}`, `---\ntags: [a, b]\n---\n${body}`);
    const idWritten = lineUpPage(
      body,
      `---\nid: 0190a5b4-0000-7000-8000-000000000000\n---\n${body}`,
    );
    for (const { results } of [changed, idWritten]) {
      expect(results).toEqual([
        { status: "unchanged", current: 0, moved: false },
        { status: "unchanged", current: 1, moved: false },
      ]);
    }
  });

  test("finds pieces unchanged when only one side has Windows line endings", () => {
    const text = page("# Title", "One\nline", "- a\n  more", "```\ncode\n```");
    const { results } = lineUpPage(text, text.replace(/\n/gu, "\r\n"));
    expect(results.map((result) => result.status)).toEqual(Array(4).fill("unchanged"));
  });
});
