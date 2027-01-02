import { describe, expect, test } from "bun:test";
import { ACTIONS, FEATURES, type ActionFacts, type Feature } from "./index.js";

const actions: readonly ActionFacts[] = ACTIONS;

// Changes to settings, records, or installed programs need no rights on Nest files.
const WITHOUT_FILES: ReadonlySet<Feature> = new Set([
  "own-preferences",
  "home-settings",
  "nests",
  "setup",
  "own-devices",
  "connections",
]);

describe("the list of actions", () => {
  test("names each action once", () => {
    const names = actions.map(({ name }) => name);
    expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([]);
  });

  test("gives every action a known feature", () => {
    expect(actions.filter(({ feature }) => !FEATURES.includes(feature))).toEqual([]);
  });

  test("names a right for every action that changes files", () => {
    const unnamed = actions.filter(
      ({ name, feature, rights, changes }) =>
        changes &&
        !WITHOUT_FILES.has(feature) &&
        // Refreshing the catalog can update ID records without editing the files.
        name !== "catalog refresh" &&
        !rights.some((right) => right !== "read"),
    );
    expect(unnamed.map(({ name }) => name)).toEqual([]);
  });

  test("asks a person before deleting for good", () => {
    const deleting = actions.filter(({ feature, changes }) => feature === "delete" && changes);
    expect(deleting.map(({ name }) => name)).toEqual(["delete", "trash delete", "trash empty"]);
    expect(deleting.filter(({ asksPerson }) => !asksPerson)).toEqual([]);
  });

  test("marks an action as asking a person or as a person's only, never both", () => {
    const personOnly = actions.filter(({ personOnly }) => personOnly);
    expect(personOnly.map(({ name }) => name)).toEqual([
      "mcp request answer",
      "web pair",
      "device add",
    ]);
    expect(personOnly.filter(({ asksPerson }) => asksPerson)).toEqual([]);
  });
});
