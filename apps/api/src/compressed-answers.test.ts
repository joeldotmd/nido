import { describe, expect, test } from "bun:test";
import { acceptsGzip } from "./compressed-answers.js";

describe("acceptsGzip", () => {
  test("takes gzip when it's named or covered by *, with a q above 0", () => {
    for (const header of [
      "gzip",
      "gzip, deflate, br",
      "br;q=1.0, GZIP;q=0.5",
      "*",
      "br, *;q=0.1",
    ]) {
      expect(acceptsGzip(header)).toBe(true);
    }
  });

  test("refuses gzip when it's missing, has q=0, or * has q=0", () => {
    for (const header of [undefined, "", "identity", "br", "gzip;q=0", "*, gzip;q=0", "*;q=0"]) {
      expect(acceptsGzip(header)).toBe(false);
    }
  });
});
