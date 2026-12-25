// @vitest-environment node
import { ICON_ROLES } from "@nido/core/icon-roles";
import { beforeAll, describe, expect, it } from "vitest";
import { dataVersion, generateIconDataFiles } from "./icon-data-plugin.ts";

// Role defaults that draw their own artwork; the others inherit another role's.
const roleDefaults = Object.values(ICON_ROLES).flatMap(({ default: source }) =>
  typeof source === "string" ? [] : [source],
);

describe("the generated icon data", () => {
  let files: Map<string, string>;
  const json = (file: string): unknown => JSON.parse(files.get(file) ?? "null");

  // Import only the icons under test. Loading all 11,000 modules can take over 60s. Production
  // builds still include every icon.
  beforeAll(async () => {
    files = await generateIconDataFiles(
      (library, name) =>
        (library === "lucide" && name === "House") ||
        roleDefaults.some((source) => source.library === library && source.name === name),
    );
  });

  it("has a per-icon file for every role default", () => {
    for (const source of roleDefaults) {
      expect(
        files.has(`${source.library}/icons/${source.name}.json`),
        `${source.library} ${source.name}`,
      ).toBe(true);
    }
  });

  it("maps Lucide's old names to the main icon", () => {
    expect(json("lucide/old-names.json")).toMatchObject({
      Home: "House",
      HomeIcon: "House",
      LucideHome: "House",
    });
  });

  it("puts Lucide's tags and old names in the search index", () => {
    expect(json("index.json")).toMatchObject({
      icons: expect.arrayContaining([
        expect.objectContaining({
          library: "lucide",
          name: "House",
          names: ["house", "home"],
          tags: expect.arrayContaining(["home", "building", "residence"]),
        }),
      ]),
    });
  });

  it("names its folder after a stable data version", () => {
    expect(dataVersion()).toMatch(/^[0-9a-f]{12}$/);
    expect(dataVersion()).toBe(dataVersion());
  });
});
