import { beforeEach, describe, expect, test } from "bun:test";
import type { CatalogEvent } from "@nido/core";
import { configureCliColor } from "../ui/style.js";
import { formatHistoryTimestamp, renderHistoryLines } from "./content-catalog.js";

beforeEach(() => configureCliColor("never"));

function event(overrides: Partial<CatalogEvent>): CatalogEvent {
  return {
    schema: "nido.content-event.v1",
    eventId: "01a0fb07-1f1e-76fd-a1c0-9e3779086fec",
    timestamp: "2026-10-02T14:22:00.911Z",
    type: "updated",
    kind: "file",
    path: "demo-project/notes/todo.txt",
    confidence: "observed",
    source: "daemon",
    ...overrides,
  };
}

describe("content history CLI formatting", () => {
  test("formats timestamps as readable local-style dates instead of raw ISO strings", () => {
    expect(formatHistoryTimestamp("2026-10-02T14:22:00.911Z", "UTC")).toBe(
      "Oct 2, 2026, 2:22:00 PM UTC",
    );
  });

  test("renders timeline output with friendly source/confidence labels", () => {
    const lines = renderHistoryLines(
      [
        event({
          type: "moved",
          fromPath: "demo-project/archive/todo.txt",
          path: "demo-project/notes/todo-back.txt",
          confidence: "confirmed",
          source: "nido-operation",
        }),
        event({
          timestamp: "2026-10-02T14:24:45.973Z",
          type: "deleted",
          path: "demo-project/notes/todo-back.txt",
          source: "daemon",
        }),
        event({ timestamp: "2026-10-02T14:25:00.000Z", source: "startup" }),
        event({ timestamp: "2026-10-02T14:26:00.000Z", source: "periodic" }),
        event({ timestamp: "2026-10-02T14:27:00.000Z", source: "on-demand" }),
      ],
      "demo-project/notes/todo-back.txt",
      { timeZone: "UTC", iconMode: "unicode" },
    );

    expect(lines.join("\n")).toBe(
      [
        "History  demo-project/notes/todo-back.txt",
        "5 events",
        "",
        "o Oct 2, 2026, 2:22:00 PM UTC",
        "|  Moved 📎todo-back.txt",
        "|  demo-project/archive/todo.txt → demo-project/notes/todo-back.txt",
        "|  Nido · Confirmed",
        "|",
        "o Oct 2, 2026, 2:24:45 PM UTC",
        "|  Deleted 📎todo-back.txt",
        "|  demo-project/notes/todo-back.txt",
        "|  Background monitor · Observed",
        "|",
        "o Oct 2, 2026, 2:25:00 PM UTC",
        "|  Updated 📎todo.txt",
        "|  demo-project/notes/todo.txt",
        "|  Background monitor · Observed",
        "|",
        "o Oct 2, 2026, 2:26:00 PM UTC",
        "|  Updated 📎todo.txt",
        "|  demo-project/notes/todo.txt",
        "|  Background monitor · Observed",
        "|",
        "o Oct 2, 2026, 2:27:00 PM UTC",
        "|  Updated 📎todo.txt",
        "|  demo-project/notes/todo.txt",
        "`  Catalog refresh · Observed",
      ].join("\n"),
    );
  });
});
