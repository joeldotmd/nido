import type { UnreadableTransfer } from "@nido/core/move-review";
import { describe, expect, it } from "vitest";
import { ApiError } from "@/api/api-client";
import {
  stoppedCopy,
  stoppedCopying,
  stoppedMove,
  stoppedRename,
  unreadableRecord,
} from "../../../../.storybook/unfinished-transfers";
import {
  actionLabel,
  canceledTitle,
  doneTitle,
  pressError,
  recoveryError,
  runningTitle,
  stoppedTitle,
  unreadableLine,
} from "./transfer-sentences";

const conflict = (code: string, message: string) =>
  new ApiError("conflict", 409, { code, message }, "Request refused.");

describe("the unfinished moves' sentences", () => {
  it("names a stopped move by its paths, with the button recovery needs", () => {
    expect(stoppedTitle(stoppedMove)).toBe(
      "The move from `resources/samples/notes.txt` to `archive/notes.txt` didn't finish.",
    );
    expect(actionLabel(stoppedMove)).toBe("Finish move");
    expect(stoppedTitle(stoppedCopying)).toBe(
      "The move from `resources/samples/notes.txt` to `archive/notes.txt` stopped before copying finished. The original is still in place.",
    );
    expect(actionLabel(stoppedCopying)).toBe("Remove incomplete copy");
  });

  it("says copy for a copy", () => {
    expect(stoppedTitle(stoppedCopy)).toBe(
      "The copy from `resources/samples/notes.txt` to `archive/notes.txt` didn't finish.",
    );
    expect(actionLabel(stoppedCopy)).toBe("Finish copy");
    expect(runningTitle(stoppedCopy, null)).toBe(
      "Copying `resources/samples/notes.txt` to `archive/notes.txt`",
    );
    expect(runningTitle(stoppedCopy, "finish")).toBe(
      "Finishing the copy from `resources/samples/notes.txt` to `archive/notes.txt`",
    );
    expect(doneTitle(stoppedCopy)).toBe(
      "Copied `resources/samples/notes.txt` to `archive/notes.txt`",
    );
    expect(canceledTitle({ ...stoppedCopy, recovery: "roll-back" })).toBe(
      "Copy canceled. The original is still at `resources/samples/notes.txt`.",
    );
  });

  it("titles the progress by what's running", () => {
    expect(runningTitle(stoppedMove, null)).toBe(
      "Moving `resources/samples/notes.txt` to `archive/notes.txt`",
    );
    expect(runningTitle(stoppedRename, null)).toBe("Renaming `notes.txt` to `meeting-notes.txt`");
    expect(runningTitle(stoppedMove, "finish")).toBe(
      "Finishing the move from `resources/samples/notes.txt` to `archive/notes.txt`",
    );
    expect(runningTitle(stoppedCopying, "clean-up")).toBe(
      "Removing the incomplete copy at `archive/notes.txt`",
    );
  });

  it("says how it ended, a rename by its names", () => {
    expect(doneTitle(stoppedMove)).toBe(
      "Moved `resources/samples/notes.txt` to `archive/notes.txt`",
    );
    expect(doneTitle(stoppedRename)).toBe("Renamed `notes.txt` to `meeting-notes.txt`");
    expect(canceledTitle(stoppedCopying)).toBe(
      "Move canceled. The original is still at `resources/samples/notes.txt`.",
    );
  });

  it("says why finishing or cleaning up didn't work", () => {
    expect(recoveryError({ systemCode: "ENOSPC" }, stoppedMove)).toBe("The disk is full.");
    const denied = { message: "EPERM: not permitted", systemCode: "EPERM" };
    expect(recoveryError(denied, stoppedCopy)).toBe(
      "You don't have permission to finish the copy.",
    );
    expect(recoveryError(denied, stoppedCopying)).toBe(
      "You don't have permission to remove the incomplete copy.",
    );
    expect(recoveryError({ message: "Unable to read `a:b`: it changed" }, stoppedMove)).toBe(
      "Unable to read `a:b`: it changed.",
    );
    expect(recoveryError({}, stoppedMove)).toBe("The move couldn't be finished.");
    expect(recoveryError({}, stoppedCopying)).toBe("The incomplete copy couldn't be removed.");
  });

  it("says nothing for a press that's already done or running, or a lost connection", () => {
    expect(pressError(conflict("transfer-running", "Running."), stoppedMove)).toBeNull();
    expect(
      pressError(
        new ApiError("not-found", 404, { code: "transfer-not-found" }, "Gone."),
        stoppedMove,
      ),
    ).toBeNull();
    expect(
      pressError(new ApiError("unreachable", null, null, "No answer."), stoppedMove),
    ).toBeNull();
    expect(
      pressError(
        conflict("move-running", "Unable to move: another move is running in this Nest."),
        stoppedMove,
      ),
    ).toBe("Another move is running in this Nest.");
    expect(pressError(new Error("Permission denied."), stoppedMove)).toBe("Permission denied.");
  });

  it("shows the path of an unreadable transfer record and the reason when known", () => {
    const at = `\`${unreadableRecord.path}\``;
    const says = (reason?: UnreadableTransfer["reason"]) =>
      unreadableLine({ ...unreadableRecord, reason });
    expect(says("incomplete")).toBe(`The transfer record at ${at} appears to be incomplete.`);
    expect(says("not-allowed")).toBe(
      `You don't have permission to read the transfer record at ${at}.`,
    );
    expect(says("invalid")).toBe(`The transfer record at ${at} has an invalid format.`);
    expect(says("other-transfer")).toBe(`The record at ${at} belongs to a different transfer.`);
    expect(says()).toBe(`The transfer record at ${at} couldn't be read.`);
  });
});
