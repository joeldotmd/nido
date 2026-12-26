import { describe, expect, it } from "vitest";
import { barWraps } from "./bar-wrap";

// Buttons 180px wide, 16px from crumbs that need 150px: one line needs 346px.
const bar = { buttons: 180, gap: 16, crumbs: 150 };

describe("barWraps", () => {
  it("keeps one line while the crumbs and buttons fit side by side", () => {
    expect(barWraps({ ...bar, room: 600 })).toBe(false);
    expect(barWraps({ ...bar, room: 346 })).toBe(false);
  });

  it("wraps once they would clash, at any width", () => {
    expect(barWraps({ ...bar, room: 345 })).toBe(true);
    expect(barWraps({ ...bar, buttons: 400, room: 560 })).toBe(true);
  });

  it("never wraps a bar without buttons, or crumbs not measured yet", () => {
    expect(barWraps({ ...bar, buttons: 0, room: 100 })).toBe(false);
    expect(barWraps({ ...bar, crumbs: 0, room: 100 })).toBe(false);
  });
});
