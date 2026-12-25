import { describe, expect, it } from "vitest";
import { parseIconIndex, queryWords, searchIcons, suggestIcons } from "./icon-search";
import { type IconIndex, type IconIndexEntry } from "@nido/ui";

const entry = (
  library: IconIndexEntry["library"],
  name: string,
  names: string[],
  tags?: string[],
): IconIndexEntry => ({
  library,
  name,
  names,
  words: [...new Set(names.flatMap((n) => n.split(" ")))],
  ...(tags && { tags }),
});

const index: IconIndex = {
  libraries: {},
  synonyms: [
    ["home", "house", "building"],
    ["trash", "bin", "delete"],
  ],
  icons: [
    entry("solar", "home", ["home"]),
    entry("lucide", "House", ["house", "home"], ["living", "residence"]),
    entry("hugeicons", "Home02Icon", ["home"]),
    entry("hugeicons", "Home10Icon", ["home"]),
    entry("lucide", "HousePlus", ["house plus"], ["add"]),
    entry("solar", "homeSmile", ["home smile"]),
    entry("solar", "buildings", ["buildings"]),
    entry("lucide", "Building", ["building"], ["office"]),
    entry("lucide", "Hotel", ["hotel"], ["building", "residence"]),
    entry("hugeicons", "Delete01Icon", ["delete"]),
    entry("lucide", "Binary", ["binary"]),
    entry("lucide", "MapPin", ["map pin"], ["address"]),
  ],
};

const found = (query: string, library?: IconIndexEntry["library"]) =>
  searchIcons(index, query, library).map(({ entry: e, rank }) => `${rank} ${e.library}/${e.name}`);

describe("icon search", () => {
  it("splits queries into lower-case words", () => {
    expect(queryWords("  House-Plus_icon 2 ")).toEqual(["house", "plus", "icon", "2"]);
    expect(queryWords(" -- ")).toEqual([]);
  });

  it("ranks exact names, then name words, whole tags, tag prefixes, then synonyms", () => {
    expect(found("home")).toEqual([
      "0 hugeicons/Home02Icon",
      "0 hugeicons/Home10Icon",
      "0 lucide/House",
      "0 solar/home",
      "1 solar/homeSmile",
      "4 lucide/Building",
      "4 lucide/Hotel",
      "4 lucide/HousePlus",
    ]);
    expect(found("resid")).toEqual(["3 lucide/Hotel", "3 lucide/House"]);
    expect(found("residence")).toEqual(["2 lucide/Hotel", "2 lucide/House"]);
  });

  it("puts a whole tag before a tag that only starts with the word", () => {
    expect(found("add")).toEqual(["2 lucide/HousePlus", "3 lucide/MapPin"]);
  });

  it("finds an old name as its one main icon", () => {
    expect(found("home", "lucide")[0]).toBe("0 lucide/House");
    expect(found("home").filter((match) => match.endsWith("/House"))).toHaveLength(1);
  });

  it("needs every word to match", () => {
    expect(found("house plus")).toEqual(["0 lucide/HousePlus"]);
    expect(found("house add")).toEqual(["2 lucide/HousePlus"]);
    expect(found("house nothing")).toEqual([]);
  });

  it("matches synonyms as whole words only", () => {
    expect(found("bin")).toEqual(["1 lucide/Binary", "4 hugeicons/Delete01Icon"]);
    expect(found("bi")).toEqual(["1 lucide/Binary"]);
  });

  it("narrows to a library and gives nothing for an empty query", () => {
    expect(found("home", "solar")).toEqual(["0 solar/home", "1 solar/homeSmile"]);
    expect(found("  ")).toEqual([]);
  });

  it("suggests icons by how well they match the role's keywords", () => {
    const names = suggestIcons(index, ["home", "house", "residence"]).map((e) => e.name);
    // House: two exact names and a tag; Home02Icon: an exact name and a synonym; Hotel: a tag and synonyms.
    expect(names.slice(0, 3)).toEqual(["House", "Home02Icon", "Home10Icon"]);
    expect(names.indexOf("Hotel")).toBeGreaterThan(2);
    expect(suggestIcons(index, ["home"], "solar", 1).map((e) => e.name)).toEqual(["home"]);
  });

  it("accepts only the index's shape", () => {
    expect(parseIconIndex(index)).toBe(index);
    expect(parseIconIndex({ ...index, icons: [{ name: "x" }] })).toBeUndefined();
    expect(parseIconIndex("<!doctype html>")).toBeUndefined();
  });
});
