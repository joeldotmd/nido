import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  addressKind,
  compactId,
  expandId,
  nestSegment,
  parseTitleAndId,
  titleSlug,
} from "./item-address.js";

const ID = "01a1080e-4f9c-7a91-9698-63da4f7099ec";
const COMPACT = "01a1080e4f9c7a91969863da4f7099ec";

describe("titleSlug", () => {
  test("keeps capitals and turns each run of spaces and punctuation into one dash", () => {
    expect(titleSlug("Planning")).toBe("Planning");
    expect(titleSlug("  Trip -- to Lisbon (2026)!  ")).toBe("Trip-to-Lisbon-2026");
    expect(titleSlug("budget 2026.xlsx")).toBe("budget-2026-xlsx");
    expect(titleSlug("Café Größe 日本語")).toBe("Café-Größe-日本語");
    expect(titleSlug("...")).toBe("");
  });

  test("cuts a long title at the last word boundary that fits", () => {
    const words = (length: number) => `${"a".repeat(length - 2)} b`;
    expect(titleSlug(words(59))).toBe(`${"a".repeat(57)}-b`);
    expect(titleSlug(words(60))).toBe(`${"a".repeat(58)}-b`);
    // 61 characters: the boundary at 59 is the last one at or before 60.
    expect(titleSlug(words(61))).toBe("a".repeat(59));
    expect(titleSlug(`${"a".repeat(60)} b`)).toBe("a".repeat(60));
    expect(titleSlug("a".repeat(70))).toBe("a".repeat(60));
    expect(titleSlug("日".repeat(70))).toBe("日".repeat(60));
    expect(titleSlug("one two three", 7)).toBe("one-two");
  });
});

describe("IDs", () => {
  test("round-trips between the UUID and its 32 hex characters", () => {
    expect(compactId(ID)).toBe(COMPACT);
    expect(expandId(COMPACT)).toBe(ID);
    expect(expandId(COMPACT.toUpperCase())).toBe(ID);
    expect(expandId(compactId(ID.toUpperCase()))).toBe(ID);
  });

  test("refuses anything but 32 hex characters", () => {
    for (const bad of ["", COMPACT.slice(1), `${COMPACT}0`, `${COMPACT.slice(1)}g`, ID]) {
      expect(expandId(bad)).toBeNull();
    }
  });

  test("splits a segment into its title and ID", () => {
    expect(parseTitleAndId(`Trip-to-Lisbon-${COMPACT}`)).toEqual({
      title: "Trip-to-Lisbon",
      id: ID,
    });
    expect(parseTitleAndId(`-${COMPACT}`)).toEqual({ title: "", id: ID });
    expect(parseTitleAndId(COMPACT)).toEqual({ title: "", id: ID });
    expect(parseTitleAndId(`Notes-${COMPACT}0`)).toBeNull();
    expect(parseTitleAndId(`Notes${COMPACT}`)).toBeNull();
    expect(parseTitleAndId("Notes")).toBeNull();
  });

  test("builds a Nest segment that parses back to the Nest's ID", () => {
    expect(nestSegment("Personal Nest", ID)).toBe(`Personal-Nest-${COMPACT}`);
    expect(parseTitleAndId(nestSegment("Personal Nest", ID))).toEqual({
      title: "Personal-Nest",
      id: ID,
    });
  });
});

describe("addressKind", () => {
  test("names Pages, folders, files and references", () => {
    expect(addressKind("page")).toBe("p");
    expect(addressKind("container")).toBe("d");
    expect(addressKind("file")).toBe("f");
    expect(addressKind("reference")).toBe("r");
    expect(addressKind("invalid-reference")).toBe("r");
    expect(addressKind("symlink")).toBe("f");
    expect(addressKind("unsupported")).toBe("f");
  });
});

// The Web bundles this module, so it may import only types, which the build erases.
test("imports nothing but types", () => {
  const source = readFileSync(new URL("./item-address.ts", import.meta.url), "utf8");
  const code = source.replace(/^import type \{[^}]*\} from "[^"]+";$/gm, "");
  expect(code).not.toMatch(
    /^\s*import\b|^\s*export\s*(?:type\s*)?(?:\*(?:\s*as\s+\w+)?|\{[^}]*\})\s*from\b|\bimport\s*\(|\brequire\s*\(/m,
  );
});
