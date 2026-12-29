import { describe, expect, it } from "bun:test";
import { ACTIONS } from "@nido/core/actions";
import { COMMAND_ACTIONS, COMMAND_ALIASES, COMMAND_GROUPS } from "./command-actions.js";
import { AREAS, SERVICES } from "./command-shape.js";
import { COMMAND_NAMES } from "./help.js";

// Include both the group name (`trash`) and its commands (`trash add`).
const commands = new Set([
  ...COMMAND_NAMES,
  ...Object.entries({ ...AREAS, ...SERVICES }).flatMap(([name, actions]) =>
    actions.map((action) => `${name} ${action}`),
  ),
]);

describe("the actions commands stand for", () => {
  it("covers every command", () => {
    const listed = new Set([
      ...Object.keys(COMMAND_ACTIONS),
      ...Object.keys(COMMAND_ALIASES),
      ...COMMAND_GROUPS,
    ]);
    const missing = [...commands].filter((command) => !listed.has(command));
    expect({ missingFromCommandActions: missing }).toEqual({ missingFromCommandActions: [] });
  });

  it("names only real commands, each once", () => {
    const listed = [
      ...Object.keys(COMMAND_ACTIONS),
      ...Object.keys(COMMAND_ALIASES),
      ...COMMAND_GROUPS,
    ];
    expect(listed.filter((name) => !commands.has(name))).toEqual([]);
    expect(listed.filter((name, index) => listed.indexOf(name) !== index)).toEqual([]);
    const aliased = Object.values(COMMAND_ALIASES);
    expect(aliased.filter((command) => !Object.hasOwn(COMMAND_ACTIONS, command))).toEqual([]);
  });

  it("names only real actions, at least one for each command", () => {
    const known = new Set<string>(ACTIONS.map(({ name }) => name));
    for (const [command, entry] of Object.entries(COMMAND_ACTIONS)) {
      const names = [entry].flat();
      const unknown = names.filter((name) => !known.has(name));
      expect({ command, unknown, empty: names.length === 0 }).toEqual({
        command,
        unknown: [],
        empty: false,
      });
    }
  });
});
