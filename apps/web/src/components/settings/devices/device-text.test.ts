import { describe, expect, it } from "vitest";
import { deviceAddedText, expiresInText, lastActiveText } from "./device-text";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe("lastActiveText", () => {
  it.each([
    [0, "Active 1m ago"],
    [-5 * MINUTE, "Active 1m ago"],
    [59 * MINUTE, "Active 59m ago"],
    [2 * HOUR, "Active 2h ago"],
    [DAY, "Active yesterday"],
    [5 * DAY, "Active 5d ago"],
  ])("%i ms after its last use", (ago, text) => {
    expect(lastActiveText(100 * DAY - ago, 100 * DAY)).toBe(text);
  });
});

it("counts down in minutes and seconds", () => {
  expect(expiresInText(599_000)).toBe("Expires in 9m 59s");
  expect(expiresInText(60_000)).toBe("Expires in 1m 0s");
  expect(expiresInText(1)).toBe("Expires in 1s");
});

it("names the new device by its system", () => {
  expect(deviceAddedText("Safari on iPhone")).toBe("iPhone added");
  expect(deviceAddedText("Browser")).toBe("Browser added");
});
