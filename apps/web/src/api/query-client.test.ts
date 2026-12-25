import { describe, expect, it } from "vitest";
import { ApiError } from "./api-client";
import { retryQuietly } from "./query-client";

const error = (kind: ApiError["kind"]) => new ApiError(kind, null, null, "Failed.");

describe("retryQuietly", () => {
  it("retries a lost connection or a server failure twice", () => {
    for (const kind of ["unreachable", "server"] as const) {
      expect([0, 1, 2].map((count) => retryQuietly(count, error(kind)))).toEqual([
        true,
        true,
        false,
      ]);
    }
  });

  it("never retries a refusal or anything that isn't an ApiError", () => {
    for (const kind of ["refused", "not-found", "conflict"] as const) {
      expect(retryQuietly(0, error(kind))).toBe(false);
    }
    expect(retryQuietly(0, new Error("boom"))).toBe(false);
  });
});
