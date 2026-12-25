import { describe, expect, it } from "vitest";
import { getImageIconFrame } from "./image-icon-frame";

describe("getImageIconFrame", () => {
  it("draws bleed artwork past whole-pixel layout boxes", () => {
    expect(getImageIconFrame(18, 1 / 3)).toEqual({ image: 30, offset: -6 });
    expect(getImageIconFrame(24, 1 / 3)).toEqual({ image: 40, offset: -8 });
    expect(getImageIconFrame(96, 1 / 3)).toEqual({ image: 160, offset: -32 });
  });

  it("draws fixed-size artwork at its own size from the box's top-left", () => {
    expect(getImageIconFrame(18, 1 / 3, 24)).toEqual({ image: 40, offset: -8 });
    expect(getImageIconFrame(96, 1 / 3, 24)).toEqual({ image: 40, offset: -8 });
    expect(getImageIconFrame("1.4em", 1 / 3, 24)).toEqual({ image: 40, offset: -8 });
  });

  it("scales relative CSS sizes with calc and leaves unframed images unchanged", () => {
    expect(getImageIconFrame("1.4em", 1 / 3)).toEqual({
      image: `calc(1.4em * ${1 + 2 / 3})`,
      offset: `calc(1.4em * ${-1 / 3})`,
    });
    expect(getImageIconFrame("1.125rem")).toEqual({ image: "1.125rem", offset: 0 });
    expect(getImageIconFrame(18)).toEqual({ image: 18, offset: 0 });
  });
});
