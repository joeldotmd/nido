import { describe, expect, test } from "bun:test";
import {
  continuationOf,
  fitToPlace,
  frontAt,
  isContainerText,
  withoutPlace,
} from "./block-place.js";

describe("continuationOf", () => {
  test("a list marker becomes spaces; indent and quote marks stay", () => {
    expect(continuationOf("- ")).toBe("  ");
    expect(continuationOf("10. ")).toBe("    ");
    expect(continuationOf("  > - ")).toBe("  >   ");
    expect(continuationOf("\t")).toBe("\t");
    expect(continuationOf("")).toBe("");
  });
});

describe("frontAt and isContainerText", () => {
  test("the text in front of an offset on its line", () => {
    const text = "one\n  > - two";
    expect(frontAt(text, text.indexOf("two"))).toBe("  > - ");
    expect(frontAt(text, 0)).toBe("");
  });

  test("only indent and quote marks are a container's text", () => {
    expect(isContainerText("  > ")).toBe(true);
    expect(isContainerText("")).toBe(true);
    expect(isContainerText("- ")).toBe(false);
  });
});

describe("withoutPlace", () => {
  test("takes what the place carries off each later line", () => {
    expect(withoutPlace("| a |\n  | - |\n  | 1 |", "- ")).toBe("| a |\n| - |\n| 1 |");
  });

  test("a line that carries less loses only what it shares with the place", () => {
    expect(withoutPlace("> a\n  >\n  > b", "  ")).toBe("> a\n>\n> b");
    expect(withoutPlace("para\n\nlazy", "  > ")).toBe("para\n\nlazy");
    expect(withoutPlace("a\n  > b", "  >   ")).toBe("a\nb");
  });

  test("quote marks count however they're spaced, on the first line and the later ones", () => {
    expect(withoutPlace("a\n   > b", "> ")).toBe("a\nb");
    expect(withoutPlace("a\n> > b", ">> ")).toBe("a\nb");
    expect(withoutPlace("| a |\n>> | - |\n>> | 1 |", "> > ")).toBe("| a |\n| - |\n| 1 |");
  });

  test("the top level carries nothing", () => {
    expect(withoutPlace("a\n  b", "")).toBe("a\n  b");
  });
});

describe("fitToPlace", () => {
  test("puts the prefix in front of each later line and keeps a quote's blank lines", () => {
    expect(fitToPlace("a\n\nb", "> ")).toBe("a\n>\nb".replace("\nb", "\n> b"));
    expect(fitToPlace("a\n\nb", "  ")).toBe("a\n\n  b");
    expect(fitToPlace("a\nb", "")).toBe("a\nb");
  });

  test("undoes withoutPlace at the same place", () => {
    const text = "<details>\n  <summary>s</summary>\n  </details>";
    expect(fitToPlace(withoutPlace(text, "  "), "  ")).toBe(text);
  });
});
