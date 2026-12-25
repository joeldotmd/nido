import { describe, expect, test } from "bun:test";
import { folded, matchRank } from "./name-search.js";

describe("name matching", () => {
  test("folds case and accents", () => {
    expect(folded("Résumé ÅNGSTRÖM")).toBe("resume angstrom");
  });

  test("ranks the exact name, then a prefix, then a substring", () => {
    expect(matchRank("Notes", "notes")).toBe(0);
    expect(matchRank("notes.md", "notes")).toBe(0);
    expect(matchRank("notes.md", "notes.md")).toBe(0);
    expect(matchRank("notes.txt.bak", "notes.txt")).toBe(0);
    expect(matchRank("notebook", "note")).toBe(1);
    expect(matchRank("my-notes", "notes")).toBe(2);
    expect(matchRank("Café menu", "cafe")).toBe(1);
    expect(matchRank("tasks", "notes")).toBeNull();
    expect(matchRank(".env", "env")).toBe(2);
  });
});
