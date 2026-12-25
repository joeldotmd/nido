// @vitest-environment node
import { createElement, forwardRef } from "react";
import { describe, expect, it } from "vitest";
import {
  exportGroups,
  hugeiconsLibrary,
  lucideLibrary,
  nameWords,
  nodesFromElements,
  solarLibrary,
} from "./extract-icons.ts";

const info = { version: "1.0.0", license: "MIT" };

describe("exportGroups", () => {
  it("reads the export names of each file", () => {
    const source = [
      "export { default as Braces, default as FirstBracketFreeIcons, default as FirstBracketIcon } from './FirstBracketIcon.js';",
      "export { default as Home, default as House } from './icons/house.mjs';",
      "export { createLucideIcon } from './createLucideIcon.mjs';",
    ].join("\n");
    expect(exportGroups(source)).toEqual([
      { file: "FirstBracketIcon", names: ["Braces", "FirstBracketFreeIcons", "FirstBracketIcon"] },
      { file: "icons/house", names: ["Home", "House"] },
      { file: "createLucideIcon", names: [] },
    ]);
  });
});

describe("nameWords", () => {
  it.each([
    ["FolderGit2", ["folder", "git"]],
    ["Home01Icon", ["home"]],
    ["menu-dots", ["menu", "dots"]],
    ["ABTestIcon", ["ab", "test"]],
    ["arrow-down-0-1", ["arrow", "down"]],
  ])("%s", (name, words) => {
    expect(nameWords(name)).toEqual(words);
  });
});

describe("hugeiconsLibrary", () => {
  const index =
    "export { default as Braces, default as FirstBracketFreeIcons, default as FirstBracketIcon } from './FirstBracketIcon.js';\n" +
    "export { default as AbacusIcon } from './AbacusIcon.js';";
  const drawings: Record<string, unknown> = {
    FirstBracketIcon: [["path", { d: "M1", key: "k1" }]],
    AbacusIcon: [["path", { d: "M2", strokeWidth: 1.5 }]],
  };

  it("keeps old names, drops FreeIcons names and strips React keys", async () => {
    const library = await hugeiconsLibrary(index, info, async (file) => ({
      default: drawings[file],
    }));
    expect(library).toEqual({
      library: "hugeicons",
      ...info,
      icons: [
        {
          name: "AbacusIcon",
          oldNames: [],
          hiddenNames: [],
          tags: [],
          drawing: [["path", { d: "M2", strokeWidth: 1.5 }]],
        },
        {
          name: "FirstBracketIcon",
          oldNames: ["Braces"],
          hiddenNames: [],
          tags: [],
          drawing: [["path", { d: "M1" }]],
        },
      ],
    });
  });

  it("loads only the icons it's asked to keep", async () => {
    const loaded: string[] = [];
    const library = await hugeiconsLibrary(
      index,
      info,
      async (file) => {
        loaded.push(file);
        return { default: drawings[file] };
      },
      (name) => name === "AbacusIcon",
    );
    expect(library.icons.map(({ name }) => name)).toEqual(["AbacusIcon"]);
    expect(loaded).toEqual(["AbacusIcon"]);
  });

  it("fails on drawing data it doesn't recognize", async () => {
    await expect(
      hugeiconsLibrary("export { default as AIcon } from './AIcon.js';", info, async () => ({
        default: [["path", { d: {} }]],
      })),
    ).rejects.toThrow('hugeicons AIcon: attribute "d" isn\'t a string or number.');
  });
});

describe("lucideLibrary", () => {
  const index =
    "export { default as Home, default as HomeIcon, default as House, default as HouseIcon, default as LucideHome, default as LucideHouse } from './icons/house.mjs';\n" +
    "export { default as Icon } from './Icon.mjs';";
  const load = async () => ({
    __iconData: { name: "house", node: [["path", { d: "M3", key: "a" }]], aliases: ["home"] },
  });

  it("finds the main name, old names, decorated names and tags", async () => {
    const library = await lucideLibrary(index, info, load, { house: ["home", "living"] });
    expect(library.icons).toEqual([
      {
        name: "House",
        oldNames: ["Home"],
        hiddenNames: ["HomeIcon", "HouseIcon", "LucideHome", "LucideHouse"],
        tags: ["home", "living"],
        drawing: [["path", { d: "M3" }]],
      },
    ]);
  });

  it("fails when no export has the file's PascalCase name", async () => {
    await expect(
      lucideLibrary("export { default as Home } from './icons/house.mjs';", info, load, {}),
    ).rejects.toThrow("lucide house: no export named House.");
  });
});

describe("nodesFromElements", () => {
  it("keeps nested elements and drops empty children", () => {
    const children = [
      createElement("g", { key: "g", opacity: 0.5 }, createElement("path", { d: "M4" })),
      null,
      createElement("circle", { cx: 12, cy: 12, r: 3 }),
    ];
    expect(nodesFromElements(children, "test")).toEqual([
      ["g", { opacity: 0.5 }, [["path", { d: "M4" }]]],
      ["circle", { cx: 12, cy: 12, r: 3 }],
    ]);
  });
});

describe("solarLibrary", () => {
  const icon = (d: string) =>
    forwardRef(() => createElement("svg", null, createElement("path", { d })));

  it("keeps only icons drawn in both styles, sorted by name", () => {
    const linear = new Map<string, unknown>([
      ["menu-dots", icon("M5")],
      ["home", icon("M6")],
      ["linear-only", icon("M7")],
    ]);
    const bold = new Map<string, unknown>([
      ["home", icon("M8")],
      ["menu-dots", icon("M9")],
    ]);
    const library = solarLibrary(info, linear, bold);
    expect(library.icons.map(({ name, drawing }) => ({ name, drawing }))).toEqual([
      { name: "home", drawing: { linear: [["path", { d: "M6" }]], bold: [["path", { d: "M8" }]] } },
      {
        name: "menu-dots",
        drawing: { linear: [["path", { d: "M5" }]], bold: [["path", { d: "M9" }]] },
      },
    ]);
  });
});
