import { expect, it } from "vitest";
import { patternProblem } from "./pattern-sentences";

it.each([
  ["", "Pattern required."],
  ["*.log", "Pattern already listed.\n“*.log”"],
  [
    "/a",
    "Invalid pattern.\nRemove `/` from the start of the pattern.\nPatterns match paths inside the Nest.",
  ],
  ["./a", "Invalid pattern.\nRemove `./` from the start of the pattern."],
  [
    "!a",
    "Pattern exceptions aren't supported.\nRemove the leading `!` only if you want to hide matching files and folders.",
  ],
  [
    "a/",
    "Invalid pattern.\nRemove the final `/`.\nHiding a folder also hides everything inside it.",
  ],
  ["a\\b", "Backslashes aren't allowed.\nReplace each `\\` with `/`."],
  ["[a", "Missing closing bracket.\nAdd `]` to close the bracket."],
  ["{a", "Missing closing brace.\nAdd `}` to close the brace."],
  ["a", null],
])("answers the pattern %j with how to correct it", (pattern, message) => {
  expect(patternProblem(pattern, ["*.log"])).toBe(message);
});
