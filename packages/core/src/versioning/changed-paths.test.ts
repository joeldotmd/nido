import { expect, test } from "bun:test";
import type { CatalogEvent } from "../content/catalog-types.js";
import { createId } from "../utils/id.js";
import { eventPaths } from "./changed-paths.js";

const event = (line: Partial<CatalogEvent>): CatalogEvent => ({
  schema: "nido.content-event.v1",
  eventId: createId(),
  timestamp: "2026-11-10T09:30:00.000Z",
  type: "updated",
  confidence: "observed",
  source: "daemon",
  ...line,
});

test.each<[string, Partial<CatalogEvent>, string[]]>([
  ["a file", { kind: "file", path: "a.txt" }, ["a.txt"]],
  ["a Page folder", { kind: "page", path: "Plan" }, ["Plan/page.md"]],
  [
    "a Page file, or a folder with such a name",
    { kind: "page", path: "a.md" },
    ["a.md", "a.md/page.md"],
  ],
  ["the Nest's own Page", { kind: "page", path: "." }, ["page.md"]],
  ["a new folder", { type: "created", kind: "container", path: "Plan" }, ["Plan/page.md"]],
  [
    "a folder that lost its Page or was a file before",
    { kind: "container", path: "Plan" },
    ["Plan", "Plan/page.md"],
  ],
  [
    "a moved Page folder",
    { type: "moved", kind: "page", path: "B", fromPath: "A" },
    ["B/page.md", "A/page.md"],
  ],
  [
    "a file that was renamed to a Page",
    { type: "moved", kind: "page", path: "a.md", fromPath: "a.txt" },
    ["a.md", "a.md/page.md", "a.txt", "a.txt/page.md"],
  ],
  [
    "an item that's back in another place",
    { type: "reappeared", kind: "file", path: "B/a.txt", fromPath: "A/a.txt" },
    ["B/a.txt", "A/a.txt"],
  ],
  [
    "a moved file",
    { type: "moved", kind: "file", path: "B/a.txt", fromPath: "A/a.txt" },
    ["B/a.txt", "A/a.txt"],
  ],
  ["a repository's mark", { type: "created", kind: "container", path: "A/.git" }, ["A/.git"]],
  ["a line without a path", { type: "repair" }, []],
])("%s", (_, line, paths) => {
  expect(eventPaths(event(line))).toEqual(paths);
});
