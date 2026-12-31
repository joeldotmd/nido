import { describe, expect, it } from "vitest";
import { DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";
import { newPageTitle } from "./new-page-title";

describe("new page title preview", () => {
  it("uses the naming settings to decide whether a title can name a folder", () => {
    const block = { text: "\\_\n", revision: "r0", blocks: { parent: null, from: 0, to: 1 } };
    const underscores = { ...DEFAULT_SETTING_VALUES, "pages.nameSeparator": "underscore" as const };
    expect(newPageTitle(block, DEFAULT_SETTING_VALUES)).toBe("_");
    expect(newPageTitle(block, underscores)).toBeNull();
    expect(newPageTitle(block, undefined)).toBe("_");
  });
});
