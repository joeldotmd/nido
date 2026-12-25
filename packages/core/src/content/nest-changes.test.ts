import { describe, expect, test } from "bun:test";
import { createId } from "../utils/id.js";
import type { CatalogEvent } from "./catalog-types.js";
import { historyChanges } from "./nest-changes.js";

function event(fields: Partial<CatalogEvent>): CatalogEvent {
  return {
    schema: "nido.content-event.v1",
    eventId: createId(),
    timestamp: "2026-11-05T10:00:00.000Z",
    type: "updated",
    confidence: "observed",
    source: "daemon",
    ...fields,
  };
}

describe("historyChanges", () => {
  const id = createId();

  test("tells a move with an ID as a move", () => {
    expect(
      historyChanges(event({ type: "moved", id, fromPath: "inbox/a.md", path: "areas/a.md" })),
    ).toEqual([{ type: "moved", id, fromPath: "inbox/a.md", path: "areas/a.md" }]);
  });

  test("tells a move without an ID as a delete and a change", () => {
    expect(
      historyChanges(event({ type: "moved", fromPath: "inbox/a.txt", path: "areas/a.txt" })),
    ).toEqual([
      { type: "deleted", id: null, path: "inbox/a.txt" },
      { type: "item-changed", path: "areas/a.txt", id: null },
    ]);
  });

  test("tells a delete as a delete", () => {
    expect(historyChanges(event({ type: "deleted", id, path: "inbox/a.md" }))).toEqual([
      { type: "deleted", id, path: "inbox/a.md" },
    ]);
  });

  test("tells the other events as a change to the item", () => {
    for (const type of [
      "created",
      "updated",
      "reappeared",
      "identity-conflict",
      "repair",
    ] as const) {
      expect(historyChanges(event({ type, path: "inbox/a.md" }))).toEqual([
        { type: "item-changed", path: "inbox/a.md", id: null },
      ]);
    }
  });

  test("skips an event without a path", () => {
    expect(historyChanges(event({ type: "repair", message: "Rebuilt" }))).toEqual([]);
  });
});
