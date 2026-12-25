import { describe, expect, test } from "bun:test";
import { shotList } from "../apps/web/.storybook/shot-list.js";
import { checkShotList, shotFileName, shotGlobals } from "./story-shots.js";

describe("shotFileName", () => {
  test("names a picture by story, size and theme", () => {
    expect(shotFileName({ story: "ui-button--sizes" }, "dark")).toBe(
      "ui-button--sizes.component.dark.png",
    );
    expect(shotFileName({ story: "ui-select--default", name: "ui-select--open" }, "light")).toBe(
      "ui-select--open.component.light.png",
    );
    expect(shotFileName({ story: "ui-activitybar--phone", size: "phone" }, "light")).toBe(
      "ui-activitybar--phone.phone.light.png",
    );
  });

  test("names Rhea's pictures, and keeps Luma's names", () => {
    expect(shotFileName({ story: "ui-button--sizes", template: "rhea" }, "dark")).toBe(
      "ui-button--sizes.rhea.component.dark.png",
    );
    expect(shotFileName({ story: "ui-button--sizes", template: "luma" }, "dark")).toBe(
      "ui-button--sizes.component.dark.png",
    );
  });

  test("names Small's and Large's pictures, and keeps Normal's names", () => {
    expect(
      shotFileName(
        {
          story: "nido-workspaceshell--nest-top",
          size: "desktop",
          template: "rhea",
          sizeSetting: "large",
        },
        "light",
      ),
    ).toBe("nido-workspaceshell--nest-top.rhea.large.desktop.light.png");
    expect(shotFileName({ story: "ui-button--sizes", sizeSetting: "small" }, "dark")).toBe(
      "ui-button--sizes.small.component.dark.png",
    );
    expect(shotFileName({ story: "ui-button--sizes", sizeSetting: "normal" }, "dark")).toBe(
      "ui-button--sizes.component.dark.png",
    );
  });
});

describe("shotGlobals", () => {
  test("sets the theme, reduced motion and the template", () => {
    expect(shotGlobals({ story: "ui-button--sizes" }, "light")).toBe(
      "theme:light;motion:reduced;styleTemplate:luma",
    );
    expect(shotGlobals({ story: "ui-button--sizes", template: "rhea" }, "dark")).toBe(
      "theme:dark;motion:reduced;styleTemplate:rhea",
    );
  });

  test("sets Size only when it isn't Normal", () => {
    expect(shotGlobals({ story: "ui-button--sizes", sizeSetting: "large" }, "light")).toBe(
      "theme:light;motion:reduced;styleTemplate:luma;size:large",
    );
    expect(shotGlobals({ story: "ui-button--sizes", sizeSetting: "normal" }, "light")).toBe(
      "theme:light;motion:reduced;styleTemplate:luma",
    );
  });
});

describe("checkShotList", () => {
  test("names a story Storybook doesn't have", () => {
    expect(checkShotList([{ story: "ui-button--gone" }], new Set(["ui-button--sizes"]))).toEqual([
      "No story with the id ui-button--gone.",
    ]);
  });

  test("names two entries that would save to the same file", () => {
    const ids = new Set(["ui-select--default"]);
    expect(
      checkShotList([{ story: "ui-select--default" }, { story: "ui-select--default" }], ids),
    ).toEqual(["Two entries are both named ui-select--default.component."]);
    expect(
      checkShotList(
        [{ story: "ui-select--default" }, { story: "ui-select--default", size: "phone" }],
        ids,
      ),
    ).toEqual([]);
  });

  test("shoots every Luma basic component in Rhea too", () => {
    const rhea = shotList.filter((shot) => shot.template === "rhea");
    expect(rhea.length).toBeGreaterThan(0);
    expect(rhea.map((shot) => shot.story)).toContain("ui-button--variants");
  });

  test.each(["vega", "nova", "maia", "mira", "lyra"])(
    "shoots every Luma basic component in %s too",
    (template) => {
      // At Normal: Rhea and Vega also have pictures at Small and Large.
      const atNormal = (name: string) =>
        shotList.filter((shot) => shot.template === name && !shot.sizeSetting);
      const shots = atNormal(template);
      expect(shots.length).toBe(atNormal("rhea").length);
      expect(shots.map((shot) => shot.story)).toContain("ui-button--variants");
    },
  );

  test("finds no two entries of the shot list sharing a file", () => {
    expect(checkShotList(shotList, new Set(shotList.map((shot) => shot.story)))).toEqual([]);
  });
});
