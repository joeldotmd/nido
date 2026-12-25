import { describe, expect, it } from "vitest";
import { clockTime, seekTarget, spokenTime, timeReadout } from "./media-time";

describe("clockTime", () => {
  it("shows minutes and seconds, and hours from an hour on", () => {
    expect(clockTime(0)).toBe("0:00");
    expect(clockTime(65.9)).toBe("1:05");
    expect(clockTime(3725)).toBe("1:02:05");
    expect(clockTime(65, true)).toBe("0:01:05");
  });

  it("shows 0:00 for a time that isn't known", () => {
    expect(clockTime(Number.NaN)).toBe("0:00");
    expect(clockTime(Number.POSITIVE_INFINITY)).toBe("0:00");
  });
});

describe("spokenTime", () => {
  it("names each unit, singular for one, and leaves out the empty ones", () => {
    expect(spokenTime(65)).toBe("1 minute 5 seconds");
    expect(spokenTime(180)).toBe("3 minutes");
    expect(spokenTime(3601)).toBe("1 hour 1 second");
    expect(spokenTime(0)).toBe("0 seconds");
  });
});

describe("timeReadout", () => {
  it("shows and reads the time of the duration", () => {
    expect(timeReadout(65, 180)).toEqual({
      text: "1:05 / 3:00",
      spoken: "1 minute 5 seconds of 3 minutes",
    });
  });

  it("lines the time up with an hour-long duration", () => {
    expect(timeReadout(65, 3725).text).toBe("0:01:05 / 1:02:05");
  });

  it("shows only the time while the duration isn't known", () => {
    expect(timeReadout(5, 0)).toEqual({ text: "0:05", spoken: "5 seconds" });
    expect(timeReadout(5, Number.NaN)).toEqual({ text: "0:05", spoken: "5 seconds" });
  });
});

describe("seekTarget", () => {
  it("keeps a seek within the file", () => {
    expect(seekTarget(65, 180)).toBe(65);
    expect(seekTarget(-5, 180)).toBe(0);
    expect(seekTarget(190, 180)).toBe(180);
  });

  it("keeps only the start while the length isn't known", () => {
    expect(seekTarget(70, Number.POSITIVE_INFINITY)).toBe(70);
    expect(seekTarget(-5, Number.POSITIVE_INFINITY)).toBe(0);
    expect(seekTarget(70, Number.NaN)).toBe(70);
  });

  it("goes nowhere for a share of an unknown length", () => {
    const infinite = Number.POSITIVE_INFINITY;
    expect(seekTarget(0.5 * infinite, infinite)).toBeNull();
    expect(seekTarget(0 * infinite, infinite)).toBeNull();
  });
});
