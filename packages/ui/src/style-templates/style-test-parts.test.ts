import { describe, expect, test } from "bun:test";
import { nidoParts } from "./parts";
import { styleTestParts } from "./style-test-parts";

describe("the style test", () => {
  test("measures every part in parts.ts, in one story each", () => {
    const listed: string[] = Object.values(styleTestParts).flat();
    expect(listed.filter((part, index) => listed.indexOf(part) !== index)).toEqual([]);
    expect(Object.keys(nidoParts).filter((part) => !listed.includes(part))).toEqual([]);
  });
});
