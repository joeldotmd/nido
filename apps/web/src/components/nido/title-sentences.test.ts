import { describe, expect, it } from "vitest";
import { ApiError } from "@/api/api-client";
import { TITLE_NOT_SAVED, titleError } from "./title-sentences";

const refused = (status: number, code: string) =>
  new ApiError(
    status === 404 ? "not-found" : status === 409 ? "conflict" : "refused",
    status,
    {
      code,
      message: `Unable to rename \`notes\`: the ${code} reason`,
    },
    "refused",
  );

describe("titleError", () => {
  it("picks its own short message for each code, never Core's command-line sentence", () => {
    const codes: [number, string][] = [
      [409, "name-taken"],
      [400, "reserved-name"],
      [400, "no-name"],
      [409, "cant-edit"],
      [404, "not-found"],
    ];
    const messages = codes.map(([status, code]) => titleError(refused(status, code)));
    expect(new Set(messages).size).toBe(codes.length);
    for (const message of messages) {
      expect(message).not.toMatch(/^Unable to/u);
      expect(message).not.toContain("`notes`");
      expect(message).not.toBe(TITLE_NOT_SAVED);
    }
  });

  it("asks you to check the title for other errors and leaves connection failures to the connection notice", () => {
    expect(titleError(refused(500, "move-failed"))).toBe(TITLE_NOT_SAVED);
    expect(titleError(new Error("offline"))).toBe(TITLE_NOT_SAVED);
    expect(titleError(new ApiError("unreachable", null, null, "offline"))).toBeNull();
  });
});
