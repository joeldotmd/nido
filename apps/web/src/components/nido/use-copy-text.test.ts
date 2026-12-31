import { expect, it } from "vitest";
import { copyAnnouncement } from "./use-copy-text";

it.each([
  ["ID", true, "ID copied."],
  ["path", true, "Path copied."],
  ["ID", false, "Copy failed. ID."],
  ["path", false, "Copy failed. Path."],
])("announces a copy of the %s, copied: %s", (what, copied, message) => {
  expect(copyAnnouncement({ text: "x", what, copied })).toBe(message);
});
