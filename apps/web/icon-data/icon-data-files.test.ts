// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { ExtractedLibrary } from "./extract-icons.ts";
import { buildIconDataFiles, parseSynonyms } from "./icon-data-files.ts";

describe("parseSynonyms", () => {
  it("reads one group per line and skips comments and blank lines", () => {
    expect(parseSynonyms("# note\n\nhome, house\n trash ,bin\n")).toEqual([
      ["home", "house"],
      ["trash", "bin"],
    ]);
  });

  it("refuses words that aren't one lower-case word", () => {
    expect(() => parseSynonyms("Home, house")).toThrow(
      'icon-synonyms.txt line 1: "Home" isn\'t one lower-case word.',
    );
    expect(() => parseSynonyms("magnifying glass, lens")).toThrow("isn't one lower-case word");
  });

  it("refuses a word in two groups", () => {
    expect(() => parseSynonyms("home, house\nhouse, building")).toThrow(
      'icon-synonyms.txt line 2: "house" is already in the group on line 1.',
    );
  });

  it("parses the checked-in list, which has the groups Nido promises", () => {
    const groups = parseSynonyms(
      readFileSync(path.join(import.meta.dirname, "icon-synonyms.txt"), "utf8"),
    );
    expect(groups).toContainEqual(
      expect.arrayContaining(["home", "house", "building", "residence"]),
    );
    expect(groups).toContainEqual(expect.arrayContaining(["trash", "delete", "bin", "remove"]));
    expect(groups).toContainEqual(
      expect.arrayContaining(["settings", "gear", "cog", "preferences"]),
    );
  });
});

describe("buildIconDataFiles", () => {
  const lucide: ExtractedLibrary = {
    library: "lucide",
    version: "1.0.0",
    license: "ISC",
    icons: [
      {
        name: "House",
        oldNames: ["Home"],
        hiddenNames: ["HouseIcon"],
        tags: ["home", "living room"],
        drawing: [["path", { d: "M1" }]],
      },
    ],
  };
  const solar: ExtractedLibrary = {
    library: "solar",
    version: "2.0.0",
    license: "MIT",
    icons: [
      {
        name: "menu-dots",
        oldNames: [],
        hiddenNames: [],
        tags: [],
        drawing: { linear: [["path", { d: "M2" }]], bold: [["path", { d: "M3" }]] },
      },
    ],
  };
  const files = buildIconDataFiles([lucide, solar], [["home", "house"]]);
  const json = (file: string): unknown => JSON.parse(files.get(file) ?? "null");

  it("writes the index with libraries, licenses, synonyms and search words", () => {
    expect(json("index.json")).toEqual({
      libraries: {
        lucide: { version: "1.0.0", license: "ISC" },
        solar: { version: "2.0.0", license: "MIT" },
      },
      synonyms: [["home", "house"]],
      icons: [
        {
          library: "lucide",
          name: "House",
          names: ["house", "home"],
          words: ["house", "home"],
          tags: ["home", "living", "room"],
        },
        { library: "solar", name: "menu-dots", names: ["menu dots"], words: ["menu", "dots"] },
      ],
    });
  });

  it("writes each library's tiles, old names and per-icon files for main names only", () => {
    expect(json("lucide/icons.json")).toEqual({
      library: "lucide",
      version: "1.0.0",
      license: "ISC",
      icons: [{ name: "House", drawing: [["path", { d: "M1" }]] }],
    });
    expect(json("lucide/old-names.json")).toEqual({ Home: "House", HouseIcon: "House" });
    expect(json("lucide/icons/House.json")).toEqual({
      name: "House",
      drawing: [["path", { d: "M1" }]],
    });
    expect(files.has("lucide/icons/Home.json")).toBe(false);
    expect(json("solar/icons/menu-dots.json")).toEqual({
      name: "menu-dots",
      drawing: { linear: [["path", { d: "M2" }]], bold: [["path", { d: "M3" }]] },
    });
    expect(json("solar/old-names.json")).toEqual({});
  });
});
