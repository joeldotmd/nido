import { expect, test } from "bun:test";
import { createId } from "../utils/id.js";
import { nestFileMistakeText } from "./history-texts.js";
import { findNestFileMistake } from "./nest-file-mistake.js";

const id = createId();
const lines = (...own: string[]) => ["{", `  "id": "${id}",`, ...own, "}", ""].join("\n");
const rest = [`  "version": 1,`, `  "displayName": "Personal",`];
const purpose = `  "purpose": "personal"`;

test.each([
  [
    "a missing comma, on its own line",
    lines(`  "version": 1`, `  "displayName": "A"`),
    3,
    "missing comma",
  ],
  ["a missing brace", `{\n  "version": 1\n\n`, 2, "missing closing }"],
  ["a comma too many", lines(...rest, `${purpose},`), 6, "missing setting name in double quotes"],
  ["a comment", lines(...rest, `  // mine`, purpose), 5, "invalid comment"],
  ["a field that isn't there", lines(`  "version": 1,`, purpose), null, "`displayName` is missing"],
  [
    "a wrong value",
    lines(...rest, `  "purpose": "fun"`),
    5,
    "`purpose` has a value that can't be used",
  ],
  [
    "private folders that aren't a list",
    lines(...rest, `${purpose},`, `  "versionHistory": {`, `    "deviceOnlyFolders": "a"`, `  }`),
    7,
    "`deviceOnlyFolders` has a value that can't be used",
  ],
  ["a list instead of the settings", "[]", null, null],
  ["nothing wrong", lines(...rest, purpose), null, null],
])("finds %s", (_, text, line, problem) => {
  expect(findNestFileMistake(text)).toEqual({ line, problem });
});

test("the text names as much as is known", () => {
  const what = "turn on version history";
  expect(nestFileMistakeText(what, { line: 12, problem: "missing comma" })).toBe(
    "Unable to turn on version history: `.nido/nest.json` has an error on line 12 (missing comma). Fix the error and run the command again.",
  );
  expect(nestFileMistakeText(what, { line: null, problem: null })).toBe(
    "Unable to turn on version history: `.nido/nest.json` has an error. Fix the error and run the command again.",
  );
});
