import { describe, expect, it } from "vitest";
import { ApiError } from "@/api/api-client";
import { TITLE_NOT_SAVED, TITLE_REFUSED, titleError, titleNotSaved } from "./title-sentences";

const refused = (status: number, code: string, folderName?: string) =>
  new ApiError(
    status === 404 ? "not-found" : status === 409 ? "conflict" : "refused",
    status,
    {
      code,
      message: `Unable to rename \`notes\`: the ${code} reason`,
      folderName,
    },
    "refused",
  );

describe("titleError", () => {
  it("shows the folder name when the title produces a reserved Windows name", () => {
    expect(titleError(refused(400, "reserved-name", "CON"))).toBe(
      "`CON` is a reserved name on Windows. Try a different title.",
    );
  });

  it("reports a failed folder rename in the title field and in the toast after the field closes", () => {
    expect(titleError(refused(500, "move-failed"))).toBe(
      "The folder couldn't be renamed. Check the page title before trying again.",
    );
    expect(titleError(refused(500, "move-failed"), "closed")).toBe(
      "The folder couldn't be renamed. Reopen the page and check its title before trying again.",
    );
  });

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

  it("suggests pressing Enter only while the rejected title is still in the page title field", () => {
    const other = refused(400, "invalid-request");
    expect(titleError(other)).toBe(TITLE_REFUSED);
    expect(titleError(other, "cell")).toBe(TITLE_NOT_SAVED);
    expect(titleError(other, "closed")).toBe(
      "Reopen the page and check the title before trying again.",
    );
    expect(titleError(refused(404, "item-gone"))).toBe("This page couldn't be found.");
    expect(titleNotSaved("Trip")).toBe("There was a problem saving the title for “Trip”.");
  });

  it("asks you to check the title for other errors and leaves connection failures to the connection notice", () => {
    expect(titleError(refused(500, "internal-error"))).toBe(TITLE_NOT_SAVED);
    expect(titleError(new Error("offline"))).toBe(TITLE_NOT_SAVED);
    expect(titleError(new ApiError("unreachable", null, null, "offline"))).toBeNull();
  });
});
