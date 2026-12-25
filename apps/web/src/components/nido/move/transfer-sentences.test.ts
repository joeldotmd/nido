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
  new ApiError("conflict", 409, { code, message }, "The Nido API answered HTTP 409.");

describe("the unfinished moves' sentences", () => {
  it("names a stopped move by its paths, with the button recovery needs", () => {
    expect(stoppedTitle(stoppedMove)).toBe(
      "A move from `resources/samples/notes.txt` to `archive/notes.txt` didn't finish.",
    );
    expect(actionLabel(stoppedMove)).toBe("Finish move");
    expect(stoppedTitle(stoppedCopying)).toBe(
      "A move from `resources/samples/notes.txt` to `archive/notes.txt` stopped while copying. Nothing was removed.",
    );
    expect(actionLabel(stoppedCopying)).toBe("Clean up");
  });

  it("says copy for a copy", () => {
    expect(stoppedTitle(stoppedCopy)).toBe(
      "A copy from `resources/samples/notes.txt` to `archive/notes.txt` didn't finish.",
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
      "Copy canceled. `resources/samples/notes.txt` was left at its original location.",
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
      "Cleaning up the move from `resources/samples/notes.txt` to `archive/notes.txt`",
    );
  });

  it("says how it ended, a rename by its names", () => {
    expect(doneTitle(stoppedMove)).toBe(
      "Moved `resources/samples/notes.txt` to `archive/notes.txt`",
    );
    expect(doneTitle(stoppedRename)).toBe("Renamed `notes.txt` to `meeting-notes.txt`");
    expect(canceledTitle(stoppedCopying)).toBe(
      "Move canceled. `resources/samples/notes.txt` was left at its original location.",
    );
  });

  it("says why finishing or cleaning up didn't work", () => {
    expect(recoveryError(stoppedMove, "The disk is full.")).toBe(
      "Unable to finish the move: The disk is full.",
    );
    expect(recoveryError(stoppedCopying, "The disk is full")).toBe(
      "Unable to clean up the move: The disk is full.",
    );
    expect(recoveryError(stoppedCopy, "The disk is full")).toBe(
      "Unable to finish the copy: The disk is full.",
    );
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
    ).toBe("Unable to move: another move is running in this Nest.");
    expect(pressError(new Error("Permission denied."), stoppedMove)).toBe(
      "Unable to finish the move: Permission denied.",
    );
  });

  it("gives an unreadable record the CLI's line", () => {
    expect(unreadableLine(unreadableRecord)).toBe(
      "Unable to read transfer 0f6b1d7e-7a43-4a55-9c1e-1c2b3d4e5f61 (`.nido/transactions/transfers/0f6b1d7e-7a43-4a55-9c1e-1c2b3d4e5f61.json`): Unexpected end of JSON input",
    );
  });
});
