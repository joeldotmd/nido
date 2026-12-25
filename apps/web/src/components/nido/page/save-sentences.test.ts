import { describe, expect, it } from "vitest";
import { PartialSave } from "../save-queue";
import { PageRefusal, PageSaveError } from "./page-save";
import {
  CHANGES_OTHER_TEXT,
  CONFLICT,
  EDITED_ELSEWHERE,
  NOT_SAVED,
  NOT_PERMITTED,
  READ_ONLY,
  refusalLine,
  refusalTag,
  retryWhen,
  saveFailure,
  secondsUntil,
  tryingAgainIn,
  unableToSave,
} from "./save-sentences";

describe("failed-save words", () => {
  it("tags a refused block by why, and gives its tooltip the toast's sentence", () => {
    expect(CONFLICT).toBe("Conflict");
    expect(NOT_SAVED).toBe("Not saved");
    expect(refusalTag("malformed")).toBe(CONFLICT);
    expect(refusalLine("malformed")).toBe(
      "Another device, an agent or someone else edited this block at the same time.",
    );
    expect(refusalTag("changes-other-text")).toBe(NOT_SAVED);
    expect(refusalLine("changes-other-text")).toBe(
      "Saving would have changed other parts of the file.",
    );
  });

  it("names the Page and counts down, one second in the singular", () => {
    expect(unableToSave("Trip plan")).toBe("Unable to save “Trip plan”");
    expect(tryingAgainIn(15)).toBe("Trying again in 15 seconds.");
    expect(tryingAgainIn(1)).toBe("Trying again in 1 second.");
    expect(secondsUntil(10_000, 5_001)).toBe(5);
    expect(secondsUntil(10_000, 9_999)).toBe(1);
    expect(secondsUntil(10_000, 12_000)).toBe(1);
  });

  it("says why for each answer, and tries again on a timer unless waiting won't fix it", () => {
    const failed = (status: "read-only" | "not-permitted" | "not-found") =>
      new PageSaveError({ status });
    expect(saveFailure(new Error("offline"))).toEqual({ kind: "retrying" });
    // The file is gone: the red bar says so, and waiting won't bring it back.
    expect(saveFailure(failed("not-found"))).toEqual({ kind: "missing" });
    expect(retryWhen(failed("not-found"))).toBe("on-change");
    expect(saveFailure(failed("not-permitted"))).toEqual({ kind: "reason", line: NOT_PERMITTED });
    expect(saveFailure(failed("read-only"))).toEqual({
      kind: "until-change",
      line: READ_ONLY,
      saveAnyway: true,
    });
    const refused = (reason: "malformed" | "changes-other-text") =>
      new PartialSave({ revision: "r1" }, new PageRefusal([{ nodes: [], reason }]));
    expect(saveFailure(refused("malformed"))).toMatchObject({ line: EDITED_ELSEWHERE });
    expect(saveFailure(refused("changes-other-text"))).toMatchObject({ line: CHANGES_OTHER_TEXT });
    // An edit Core can't write fails the whole save, tried again like any other.
    const cannot = new PageSaveError({
      status: "refused",
      refused: [{ edit: 0, reason: "cannot-write", message: "No." }],
    });
    expect(saveFailure(cannot)).toEqual({ kind: "retrying" });
    // Refusals this save couldn't leave out: the same edits would be refused again, so they wait.
    const stillRefused = (reason: "malformed" | "changes-other-text") =>
      new PageSaveError({ status: "refused", refused: [{ edit: 0, reason, message: "No." }] });
    expect(saveFailure(stillRefused("malformed"))).toEqual({
      kind: "until-change",
      line: EDITED_ELSEWHERE,
      saveAnyway: false,
    });
    expect(saveFailure(stillRefused("changes-other-text"))).toMatchObject({
      line: CHANGES_OTHER_TEXT,
    });
    expect(retryWhen(stillRefused("malformed"))).toBe("on-change");
    expect(retryWhen(cannot)).toBe("timer");

    expect(retryWhen(new Error("offline"))).toBe("timer");
    expect(retryWhen(failed("not-permitted"))).toBe("timer");
    expect(retryWhen(failed("read-only"))).toBe("on-change");
  });
});
