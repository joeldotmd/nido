import { describe, expect, test } from "bun:test";
import { MAX_NAME_BYTES } from "../filesystem/nest-exclusions.js";
import {
  freePageName,
  isReservedName,
  nameFromTitle,
  pageNamingFromSettings,
} from "./page-names.js";

describe("the name a title makes", () => {
  test("spaces become dashes and the name is lowercased", () => {
    expect(nameFromTitle("Kanban Board")).toBe("kanban-board");
    expect(nameFromTitle("  Trip   plan ")).toBe("trip-plan");
    expect(nameFromTitle("Untitled")).toBe("untitled");
  });

  test("characters some system refuses are dropped", () => {
    expect(nameFromTitle('a/b\\c:d*e?f"g<h>i|j')).toBe("abcdefghij");
    expect(nameFromTitle("Q1: plan")).toBe("q1-plan");
  });

  test("control characters, tabs and line breaks separate words", () => {
    expect(nameFromTitle("one\ttwo\nthree\u0000four\u007ffive")).toBe("one-two-three-four-five");
  });

  test("other punctuation and letters are kept", () => {
    expect(nameFromTitle("What's next, Ana?")).toBe("what's-next,-ana");
    expect(nameFromTitle("Café Ñandú")).toBe("café-ñandú");
  });

  test("leading and trailing dots, spaces and separators are dropped", () => {
    expect(nameFromTitle("...hidden")).toBe("hidden");
    expect(nameFromTitle("Notes...")).toBe("notes");
    expect(nameFromTitle("- list -")).toBe("list");
  });

  test("a title with nothing usable makes no name", () => {
    for (const title of ["", "   ", "...", "/", '?:*"<>|', ". .", "\u0001"]) {
      expect(nameFromTitle(title)).toBeNull();
    }
  });

  test("each separator joins the words, and Keep capitals (iPhone) preserves capital letters", () => {
    expect(nameFromTitle("Kanban Board", { separator: "_", lowercase: true })).toBe("kanban_board");
    expect(nameFromTitle("Kanban Board", { separator: ".", lowercase: true })).toBe("kanban.board");
    expect(nameFromTitle("Kanban Board", { separator: " ", lowercase: true })).toBe("kanban board");
    expect(nameFromTitle("Kanban Board", { separator: "-", lowercase: false })).toBe(
      "Kanban-Board",
    );
    expect(nameFromTitle(" iOS  App ", { separator: " ", lowercase: false })).toBe("iOS App");
  });

  test("a composed and a decomposed accent make the same name", () => {
    expect(nameFromTitle("Cafe\u0301")).toBe(nameFromTitle("Caf\u00e9"));
  });

  test("a long title is cut on whole characters to fit the byte limit", () => {
    const name = nameFromTitle("é".repeat(300))!;
    expect(Buffer.byteLength(name)).toBeLessThanOrEqual(MAX_NAME_BYTES);
    expect(name).toBe("é".repeat(Math.floor(MAX_NAME_BYTES / 2)));
  });

  test("shortens a very long title to fit the folder name limit in under 1s", () => {
    const started = performance.now();
    const name = nameFromTitle("word ".repeat(10_000) + "😀".repeat(10_000)) ?? "";
    expect(performance.now() - started).toBeLessThan(1000);
    expect(Buffer.byteLength(name)).toBeLessThanOrEqual(MAX_NAME_BYTES);
    expect(name.startsWith("word-word-")).toBe(true);
  });
});

describe("names Windows reserves", () => {
  test("with or without an extension, in any case", () => {
    for (const name of ["con", "CON", "nul", "aux", "prn", "com1", "LPT9", "com¹", "con.notes"]) {
      expect(isReservedName(name)).toBe(true);
    }
    for (const name of ["cons", "console", "com", "lpt10", "my-con", "untitled"]) {
      expect(isReservedName(name)).toBe(false);
    }
  });
});

describe("a free name for a new Page", () => {
  const takenOf =
    (...names: string[]) =>
    async (candidate: string) =>
      names.includes(candidate);

  test("a free name is used as it is", async () => {
    expect(await freePageName("kanban-board", takenOf())).toBe("kanban-board");
  });

  test("a taken name gets the next number, joined with the separator", async () => {
    expect(await freePageName("kanban-board", takenOf("kanban-board"))).toBe("kanban-board-2");
    expect(await freePageName("kanban-board", takenOf("kanban-board", "kanban-board-2"))).toBe(
      "kanban-board-3",
    );
    expect(
      await freePageName("kanban board", takenOf("kanban board"), {
        separator: " ",
        lowercase: true,
      }),
    ).toBe("kanban board 2");
  });

  test("a reserved name is numbered, before its first period when it has one", async () => {
    expect(await freePageName("con", takenOf())).toBe("con-2");
    expect(await freePageName("CON", takenOf())).toBe("CON-2");
    expect(await freePageName("con.notes", takenOf(), { separator: ".", lowercase: true })).toBe(
      "con-2.notes",
    );
    expect(await freePageName("con.txt", takenOf())).toBe("con-2.txt");
  });

  test("a numbered name still fits the byte limit", async () => {
    const long = "a".repeat(MAX_NAME_BYTES);
    const name = (await freePageName(long, takenOf(long)))!;
    expect(name.endsWith("-2")).toBe(true);
    expect(Buffer.byteLength(name)).toBe(MAX_NAME_BYTES);
  });

  test("no name when every number is taken", async () => {
    expect(await freePageName("x", async () => true)).toBeNull();
  });
});

describe("the naming the settings choose", () => {
  test("each separator and case maps to its naming", () => {
    expect(
      pageNamingFromSettings({ "pages.nameSeparator": "dash", "pages.nameCase": "lowercase" }),
    ).toEqual({ separator: "-", lowercase: true });
    expect(
      pageNamingFromSettings({ "pages.nameSeparator": "underscore", "pages.nameCase": "keep" }),
    ).toEqual({ separator: "_", lowercase: false });
    expect(
      pageNamingFromSettings({ "pages.nameSeparator": "period", "pages.nameCase": "keep" }),
    ).toEqual({ separator: ".", lowercase: false });
    expect(
      pageNamingFromSettings({ "pages.nameSeparator": "space", "pages.nameCase": "lowercase" }),
    ).toEqual({ separator: " ", lowercase: true });
  });
});
