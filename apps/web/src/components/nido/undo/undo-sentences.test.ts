import type { UndoItemPlace, UndoPlaces } from "@nido/core/content-contract";
import { describe, expect, it } from "vitest";
import {
  undoFailedText,
  undoNotReceivedText,
  undoOfflineText,
  undoUnconfirmedText,
  type OriginalChange,
  type UndoFailure,
  type UndoLabel,
  type UndoMessage,
} from "./undo-sentences";

const nestName = "Personal";
const changes = {
  move: { kind: "move", from: "inbox/notes", to: "work/notes", nestName },
  rename: { kind: "rename", from: "work/draft", to: "work/notes", nestName },
  trash: { kind: "trash", path: "work/notes", nestName },
  restore: { kind: "restore", path: "work/notes", nestName },
} satisfies Record<string, OriginalChange>;
type Kind = keyof typeof changes;

const inNest = (path: string): UndoItemPlace => ({ in: "nest", path });
const inTrash: UndoItemPlace = { in: "trash" };

/** Return the item’s location before the click and its expected location if the action succeeds. */
function placesOf(label: UndoLabel, kind: Kind): { before: UndoItemPlace; after: UndoItemPlace } {
  const original = changes[kind];
  const [first, last] =
    "path" in original
      ? original.kind === "trash"
        ? [inNest(original.path), inTrash]
        : [inTrash, inNest(original.path)]
      : [inNest(original.from), inNest(original.to)];
  return label === "Undo" ? { before: last, after: first } : { before: first, after: last };
}

type Say = (label: UndoLabel, kind: Kind) => UndoMessage;
const failed =
  (error: UndoFailure): Say =>
  (label, kind) =>
    undoFailedText(error, changes[kind], label);
const stopped =
  (at: "before" | "after" | null): Say =>
  (label, kind) => {
    const item = at && placesOf(label, kind)[at];
    return undoFailedText({ code: "incomplete" }, changes[kind], label, false, { item });
  };
const unconfirmed =
  (at: "before" | "after" | null, dropped = false): Say =>
  (label, kind) => {
    const item = at && placesOf(label, kind)[at];
    return undoUnconfirmedText(changes[kind], label, dropped, { item });
  };

const CASES = {
  "Files changed": failed({ code: "changed" }),
  "Item gone": (label, kind) => {
    const code = placesOf(label, kind).before.in === "trash" ? "not-in-trash" : "changed";
    return failed({ code, cause: "item-gone" })(label, kind);
  },
  "Name taken": failed({ code: "refused", cause: "name-taken" }),
  "No longer in the trash": failed({ code: "not-in-trash", cause: "restored" }),
  "Request never arrived": (label, kind) => undoNotReceivedText(changes[kind], label),
  "Still in place": stopped("before"),
  "Location unknown": stopped(null),
  "Still offline": (label, kind) => undoOfflineText(changes[kind], label, "dropped"),
  "Result unconfirmed": unconfirmed(null, true),
  "Stopped · destination verified": stopped("after"),
  "Unconfirmed · destination verified": unconfirmed("after", true),
  "Unconfirmed · unchanged": unconfirmed("before", true),
  "Server unreachable": (label, kind) => undoOfflineText(changes[kind], label, "unreachable"),
  "No answer · no known disconnect": unconfirmed(null),
  "Signed out": failed({ code: "not-signed-in" }),
  "Other Nest": failed({ code: "other-nest" }),
  "Too old": failed({ code: "too-old" }),
  "Earlier change unfinished": failed({ code: "unfinished" }),
  "Nest not found": failed({ code: "nest-not-found" }),
  "Change not found": failed({ code: "not-found" }),
  "Permanently deleted": failed({ code: "deleted" }),
  "Files couldn’t be checked": failed({ code: "changed", cause: "not-checked" }),
  "Invalid request": failed({ code: "invalid-request" }),
  "Folder missing": failed({ code: "refused", cause: "folder-missing" }),
  "File in use": (label, kind) => {
    const at = placesOf(label, kind).before;
    const path = at.in === "nest" ? at.path : "";
    return failed({ code: "refused", message: `Unable to undo: \`${path}\` is in use.` })(
      label,
      kind,
    );
  },
  "Trash entry missing or unreadable": failed({ code: "not-in-trash" }),
  "No known reason": failed({ code: "internal-error", message: "EIO: /private/path" }),
} satisfies Record<string, Say>;

describe("An earlier undo in the way", () => {
  it.each<[UndoLabel, Kind, string]>([
    ["Undo", "move", "Couldn’t move “notes” back"],
    ["Redo", "move", "Couldn’t move “notes”"],
    ["Undo", "rename", "Couldn’t rename “notes” back"],
    ["Redo", "rename", "Couldn’t rename “draft”"],
    ["Undo", "trash", "Couldn’t restore “notes”"],
    ["Redo", "trash", "Couldn’t move “notes” to trash"],
    ["Undo", "restore", "Couldn’t move “notes” back to trash"],
    ["Redo", "restore", "Couldn’t restore “notes”"],
  ])("%s · %s says how to get it out of the way", (label, kind, title) => {
    const earlier = { code: "unfinished", cause: "earlier-undo" } as const;
    expect(failed(earlier)(label, kind)).toEqual({
      title,
      description: "An earlier undo didn’t finish. Run `nido recover`, then try again.",
    });
    const damagedFile = ".nido/transactions/undos/undo-1.json";
    expect(failed({ ...earlier, damagedFile })(label, kind)).toEqual({
      title,
      description:
        "An earlier undo’s file is damaged. Delete `.nido/transactions/undos/undo-1.json`, then try again.",
    });
  });
});

describe("Page title changes", () => {
  const title: OriginalChange = { kind: "title", from: "Plans A/B", to: "Trips 1/2", nestName };

  it("keeps both full titles, including slashes, in Undo and Redo failures", () => {
    expect(undoFailedText({ code: "changed" }, title, "Undo").description).toBe(
      "“Trips 1/2” couldn’t be renamed back to “Plans A/B” because the app couldn’t match the page to its saved title and folder name.",
    );
    expect(undoFailedText({ code: "changed" }, title, "Redo").description).toBe(
      "“Plans A/B” couldn’t be renamed to “Trips 1/2” because the app couldn’t match the page to its saved title and folder name.",
    );
  });

  it("asks which title the page has even when its folder is known", () => {
    const places = { item: inNest("work/plans") };
    expect(undoFailedText({ code: "incomplete" }, title, "Undo", false, places)).toEqual({
      title: "Undo didn’t finish",
      description:
        "Check whether the page title changed back to “Plans A/B” or is still “Trips 1/2”.",
    });
    expect(undoFailedText({ code: "incomplete" }, title, "Redo", false, places)).toEqual({
      title: "Redo didn’t finish",
      description: "Check whether the page title changed to “Trips 1/2” or is still “Plans A/B”.",
    });
    expect(undoUnconfirmedText(title, "Undo", true, places)).toEqual({
      title: "The app couldn’t tell if Undo worked",
      description:
        "The connection dropped, so check whether the page title changed back to “Plans A/B”.",
    });
    expect(undoUnconfirmedText(title, "Redo", true, places)).toEqual({
      title: "The app couldn’t tell if Redo worked",
      description:
        "The connection dropped, so check whether the page title changed to “Trips 1/2”.",
    });
  });
});

describe("Copies", () => {
  const copy: OriginalChange = { kind: "copy", path: "work/notes (2)", nestName };
  const inWork = { item: inNest("work/notes (2)") };

  it("says Undo moves the copy to trash for the first time", () => {
    const changed = undoFailedText({ code: "changed" }, copy, "Undo");
    expect(changed.description).toBe(
      "“notes (2)” couldn’t be moved to trash because some files have changed since you made the copy.",
    );
    expect(undoFailedText({ code: "incomplete" }, copy, "Undo", false, inWork).description).toBe(
      "“notes (2)” is still in `work` because the move to trash stopped partway.",
    );
    expect(undoUnconfirmedText(copy, "Undo", true, { item: inTrash }).description).toBe(
      "“notes (2)” is in the trash.",
    );
    expect(undoOfflineText(copy, "Undo", "dropped").description).toBe(
      "Once you’re back online, the app will check whether “notes (2)” went to trash.",
    );
    const earlier = { code: "unfinished", cause: "earlier-undo" } as const;
    expect(undoFailedText(earlier, copy, "Undo").title).toBe("Couldn’t move “notes (2)” to trash");
  });

  it("names the destination when a name conflict prevents Redo from restoring the copy", () => {
    expect(undoFailedText({ code: "refused", cause: "name-taken" }, copy, "Redo").description).toBe(
      "“notes (2)” couldn’t be restored to `work` because an item with that name already exists there.",
    );
  });

  it("says both the copy and the item it replaced are in the trash", () => {
    const places = { item: inTrash, replaced: inTrash };
    expect(undoFailedText({ code: "incomplete" }, copy, "Undo", true, places).description).toBe(
      "“notes (2)” and the item it replaced are both in the trash.",
    );
  });
});

describe("Undo · move", () => {
  it.each<[keyof typeof CASES, string, string]>([
    [
      "Files changed",
      "Undo failed",
      "“notes” couldn’t be moved back to `inbox` because some files have changed since the move.",
    ],
    ["Item gone", "Undo failed", "“notes” couldn’t be moved back because it no longer exists."],
    [
      "Name taken",
      "Undo failed",
      "“notes” couldn’t be moved back to `inbox` because an item with that name already exists there.",
    ],
    [
      "Request never arrived",
      "Undo failed",
      "“notes” couldn’t be moved back to `inbox` because the connection dropped before the request reached the server.",
    ],
    [
      "Still in place",
      "Undo failed",
      "“notes” is still in `work` because the move back to `inbox` stopped partway.",
    ],
    [
      "Location unknown",
      "Undo didn’t finish",
      "Look in `inbox` and `work` to see where “notes” is now.",
    ],
    [
      "Still offline",
      "The connection dropped during Undo",
      "Once you’re back online, the app will check whether “notes” moved back to `inbox`.",
    ],
    [
      "Result unconfirmed",
      "The app couldn’t tell if Undo worked",
      "The connection dropped, so check `inbox` and `work` to see if “notes” moved back.",
    ],
    ["Stopped · destination verified", "Undo didn’t finish", "“notes” is back in `inbox`."],
    [
      "Unconfirmed · destination verified",
      "The app couldn’t tell if Undo worked",
      "“notes” is back in `inbox`.",
    ],
    [
      "Unconfirmed · unchanged",
      "The app couldn’t tell if Undo worked",
      "“notes” is still in `work`.",
    ],
    [
      "Server unreachable",
      "Undo is waiting for the server",
      "When the app reconnects, it’ll check whether “notes” moved back to `inbox`.",
    ],
    [
      "No answer · no known disconnect",
      "The app couldn’t tell if Undo worked",
      "Look in `inbox` and `work` to see where “notes” is now.",
    ],
    [
      "Signed out",
      "Undo failed",
      "“notes” couldn’t be moved back to `inbox` because you’re signed out.",
    ],
    [
      "Other Nest",
      "Undo failed",
      "“notes” couldn’t be moved back to `inbox` because it came from outside this Nest.",
    ],
    [
      "Too old",
      "Undo failed",
      "“notes” couldn’t be moved back to `inbox` because the app didn’t keep enough information about older changes.",
    ],
    [
      "Earlier change unfinished",
      "Undo failed",
      "“notes” couldn’t be moved back to `inbox` because the original move didn’t go through.",
    ],
    [
      "Nest not found",
      "Undo failed",
      "“notes” couldn’t be moved back to `inbox` because the app can’t find the original Nest.",
    ],
    [
      "Change not found",
      "Undo failed",
      "“notes” couldn’t be moved back to `inbox` because the app can’t find the original change.",
    ],
    [
      "Permanently deleted",
      "Undo failed",
      "“notes” couldn’t be moved because it was permanently deleted.",
    ],
    [
      "Files couldn’t be checked",
      "Undo failed",
      "“notes” couldn’t be moved back to `inbox` because the app couldn’t tell whether the files had changed.",
    ],
    [
      "Invalid request",
      "Undo failed",
      "“notes” couldn’t be moved back to `inbox` because the server rejected the request.",
    ],
    [
      "Folder missing",
      "Undo failed",
      "“notes” couldn’t be moved because the folder `inbox` no longer exists.",
    ],
    [
      "File in use",
      "Undo failed",
      "“notes” couldn’t be moved back to `inbox` because `work/notes` is in use.",
    ],
    ["No known reason", "Undo failed", "“notes” couldn’t be moved back to `inbox`."],
  ])("%s", (name, title, description) => {
    expect(CASES[name]("Undo", "move")).toEqual({ title, description });
  });
});

describe("Undo · rename", () => {
  it.each<[keyof typeof CASES, string, string]>([
    [
      "Files changed",
      "Undo failed",
      "“notes” couldn’t be renamed back to “draft” because some files have changed since the rename.",
    ],
    [
      "Item gone",
      "Undo failed",
      "“notes” couldn’t be renamed back to “draft” because it no longer exists.",
    ],
    [
      "Name taken",
      "Undo failed",
      "“notes” couldn’t be renamed back to “draft” because another item in the same folder already has that name.",
    ],
    [
      "Request never arrived",
      "Undo failed",
      "“notes” couldn’t be renamed back to “draft” because the connection dropped before the request reached the server.",
    ],
    [
      "Still in place",
      "Undo failed",
      "The item is still called “notes” because the change back to “draft” stopped partway.",
    ],
    [
      "Location unknown",
      "Undo didn’t finish",
      "Check whether the item is still called “notes” or has its old name, “draft”.",
    ],
    [
      "Still offline",
      "The connection dropped during Undo",
      "Once you’re back online, the app will check whether “notes” changed back to “draft”.",
    ],
    [
      "Result unconfirmed",
      "The app couldn’t tell if Undo worked",
      "The connection dropped, so check if “notes” is called “draft” again.",
    ],
    ["Stopped · destination verified", "Undo didn’t finish", "“notes” is called “draft” again."],
    [
      "Unconfirmed · destination verified",
      "The app couldn’t tell if Undo worked",
      "“notes” is called “draft” again.",
    ],
    [
      "Unconfirmed · unchanged",
      "The app couldn’t tell if Undo worked",
      "The item is still called “notes”.",
    ],
    [
      "Server unreachable",
      "Undo is waiting for the server",
      "When the app reconnects, it’ll check whether “notes” changed back to “draft”.",
    ],
    [
      "No answer · no known disconnect",
      "The app couldn’t tell if Undo worked",
      "Check whether the item is still called “notes” or has its old name, “draft”.",
    ],
    [
      "Signed out",
      "Undo failed",
      "“notes” couldn’t be renamed back to “draft” because you’re signed out.",
    ],
    [
      "Other Nest",
      "Undo failed",
      "“notes” couldn’t be renamed back to “draft” because it came from outside this Nest.",
    ],
    [
      "Too old",
      "Undo failed",
      "“notes” couldn’t be renamed back to “draft” because the app didn’t keep enough information about older changes.",
    ],
    [
      "Earlier change unfinished",
      "Undo failed",
      "“notes” couldn’t be renamed back to “draft” because the original name change didn’t go through.",
    ],
    [
      "Nest not found",
      "Undo failed",
      "“notes” couldn’t be renamed back to “draft” because the app can’t find the original Nest.",
    ],
    [
      "Change not found",
      "Undo failed",
      "“notes” couldn’t be renamed back to “draft” because the app can’t find the original change.",
    ],
    [
      "Permanently deleted",
      "Undo failed",
      "“notes” couldn’t be renamed because it was permanently deleted.",
    ],
    [
      "Files couldn’t be checked",
      "Undo failed",
      "“notes” couldn’t be renamed back to “draft” because the app couldn’t tell whether the files had changed.",
    ],
    [
      "Invalid request",
      "Undo failed",
      "“notes” couldn’t be renamed back to “draft” because the server rejected the request.",
    ],
    ["No known reason", "Undo failed", "“notes” couldn’t be renamed back to “draft”."],
  ])("%s", (name, title, description) => {
    expect(CASES[name]("Undo", "rename")).toEqual({ title, description });
  });
});

describe("Undo · trash", () => {
  it.each<[keyof typeof CASES, string, string]>([
    [
      "Files changed",
      "Undo failed",
      "“notes” couldn’t be restored to `work` because some files have changed since you moved it to trash.",
    ],
    ["Item gone", "Undo failed", "“notes” couldn’t be restored because it no longer exists."],
    [
      "Name taken",
      "Undo failed",
      "“notes” couldn’t be restored to `work` because an item with that name already exists there.",
    ],
    [
      "No longer in the trash",
      "Undo failed",
      "“notes” couldn’t be restored because it’s no longer in the trash.",
    ],
    [
      "Request never arrived",
      "Undo failed",
      "“notes” couldn’t be restored to `work` because the connection dropped before the request reached the server.",
    ],
    [
      "Still in place",
      "Undo failed",
      "“notes” is still in the trash because the restore stopped partway.",
    ],
    [
      "Location unknown",
      "Undo didn’t finish",
      "Check `work` and the trash to see if “notes” was restored.",
    ],
    [
      "Still offline",
      "The connection dropped during Undo",
      "Once you’re back online, the app will check whether “notes” was restored to `work`.",
    ],
    [
      "Result unconfirmed",
      "The app couldn’t tell if Undo worked",
      "The connection dropped, so check `work` and the trash to see if “notes” was restored.",
    ],
    ["Stopped · destination verified", "Undo didn’t finish", "“notes” is back in `work`."],
    [
      "Unconfirmed · destination verified",
      "The app couldn’t tell if Undo worked",
      "“notes” is back in `work`.",
    ],
    [
      "Unconfirmed · unchanged",
      "The app couldn’t tell if Undo worked",
      "“notes” is still in the trash.",
    ],
    [
      "Server unreachable",
      "Undo is waiting for the server",
      "When the app reconnects, it’ll check whether “notes” was restored to `work`.",
    ],
    [
      "No answer · no known disconnect",
      "The app couldn’t tell if Undo worked",
      "Check `work` and the trash to see if “notes” was restored.",
    ],
    [
      "Signed out",
      "Undo failed",
      "“notes” couldn’t be restored to `work` because you’re signed out.",
    ],
    [
      "Other Nest",
      "Undo failed",
      "“notes” couldn’t be restored to `work` because it came from outside this Nest.",
    ],
    [
      "Too old",
      "Undo failed",
      "“notes” couldn’t be restored to `work` because the app didn’t keep enough information about older changes.",
    ],
    [
      "Earlier change unfinished",
      "Undo failed",
      "“notes” couldn’t be restored to `work` because the original move to trash didn’t go through.",
    ],
    [
      "Nest not found",
      "Undo failed",
      "“notes” couldn’t be restored to `work` because the app can’t find the original Nest.",
    ],
    [
      "Change not found",
      "Undo failed",
      "“notes” couldn’t be restored to `work` because the app can’t find the original change.",
    ],
    [
      "Permanently deleted",
      "Undo failed",
      "“notes” couldn’t be restored because it was permanently deleted.",
    ],
    [
      "Files couldn’t be checked",
      "Undo failed",
      "“notes” couldn’t be restored to `work` because the app couldn’t tell whether the files had changed.",
    ],
    [
      "Invalid request",
      "Undo failed",
      "“notes” couldn’t be restored to `work` because the server rejected the request.",
    ],
    [
      "Folder missing",
      "Undo failed",
      "“notes” couldn’t be restored because the folder `work` no longer exists.",
    ],
    [
      "Trash entry missing or unreadable",
      "Undo failed",
      "“notes” couldn’t be restored because the app couldn’t find it in the trash.",
    ],
    ["No known reason", "Undo failed", "“notes” couldn’t be restored to `work`."],
  ])("%s", (name, title, description) => {
    expect(CASES[name]("Undo", "trash")).toEqual({ title, description });
  });
});

describe("Undo · restore", () => {
  it.each<[keyof typeof CASES, string, string]>([
    [
      "Files changed",
      "Undo failed",
      "“notes” couldn’t be moved back to trash because some files have changed since you restored it.",
    ],
    ["Item gone", "Undo failed", "“notes” couldn’t be moved to trash because it no longer exists."],
    [
      "Request never arrived",
      "Undo failed",
      "“notes” couldn’t be moved back to trash because the connection dropped before the request reached the server.",
    ],
    [
      "Still in place",
      "Undo failed",
      "“notes” is still in `work` because the move back to trash stopped partway.",
    ],
    [
      "Location unknown",
      "Undo didn’t finish",
      "Check the trash and `work` to see where “notes” is now.",
    ],
    [
      "Still offline",
      "The connection dropped during Undo",
      "Once you’re back online, the app will check whether “notes” went back to trash.",
    ],
    [
      "Result unconfirmed",
      "The app couldn’t tell if Undo worked",
      "The connection dropped, so check the trash and `work` to see where “notes” is now.",
    ],
    ["Stopped · destination verified", "Undo didn’t finish", "“notes” is back in the trash."],
    [
      "Unconfirmed · destination verified",
      "The app couldn’t tell if Undo worked",
      "“notes” is back in the trash.",
    ],
    [
      "Unconfirmed · unchanged",
      "The app couldn’t tell if Undo worked",
      "“notes” is still in `work`.",
    ],
    [
      "Server unreachable",
      "Undo is waiting for the server",
      "When the app reconnects, it’ll check whether “notes” went back to trash.",
    ],
    [
      "No answer · no known disconnect",
      "The app couldn’t tell if Undo worked",
      "Check the trash and `work` to see where “notes” is now.",
    ],
    [
      "Signed out",
      "Undo failed",
      "“notes” couldn’t be moved back to trash because you’re signed out.",
    ],
    [
      "Other Nest",
      "Undo failed",
      "“notes” couldn’t be moved back to trash because it came from outside this Nest.",
    ],
    [
      "Too old",
      "Undo failed",
      "“notes” couldn’t be moved back to trash because the app didn’t keep enough information about older changes.",
    ],
    [
      "Earlier change unfinished",
      "Undo failed",
      "“notes” couldn’t be moved back to trash because the original restore didn’t finish.",
    ],
    [
      "Nest not found",
      "Undo failed",
      "“notes” couldn’t be moved back to trash because the app can’t find the original Nest.",
    ],
    [
      "Change not found",
      "Undo failed",
      "“notes” couldn’t be moved back to trash because the app can’t find the original change.",
    ],
    [
      "Permanently deleted",
      "Undo failed",
      "“notes” couldn’t be moved to trash because it was permanently deleted.",
    ],
    [
      "Files couldn’t be checked",
      "Undo failed",
      "“notes” couldn’t be moved back to trash because the app couldn’t tell whether the files had changed.",
    ],
    [
      "Invalid request",
      "Undo failed",
      "“notes” couldn’t be moved back to trash because the server rejected the request.",
    ],
    ["No known reason", "Undo failed", "“notes” couldn’t be moved back to trash."],
  ])("%s", (name, title, description) => {
    expect(CASES[name]("Undo", "restore")).toEqual({ title, description });
  });
});

describe("Redo · move", () => {
  it.each<[keyof typeof CASES, string, string]>([
    [
      "Files changed",
      "Redo failed",
      "“notes” couldn’t be moved to `work` because some files have changed since you moved it back to `inbox`.",
    ],
    ["Item gone", "Redo failed", "“notes” couldn’t be moved because it no longer exists."],
    [
      "Name taken",
      "Redo failed",
      "“notes” couldn’t be moved to `work` because an item with that name already exists there.",
    ],
    [
      "Request never arrived",
      "Redo failed",
      "“notes” couldn’t be moved to `work` because the connection dropped before the request reached the server.",
    ],
    [
      "Still in place",
      "Redo failed",
      "“notes” is still in `inbox` because the move to `work` stopped partway.",
    ],
    [
      "Location unknown",
      "Redo didn’t finish",
      "Look in `work` and `inbox` to see where “notes” is now.",
    ],
    [
      "Still offline",
      "The connection dropped during Redo",
      "Once you’re back online, the app will check whether “notes” moved to `work`.",
    ],
    [
      "Result unconfirmed",
      "The app couldn’t tell if Redo worked",
      "The connection dropped, so look in `work` and `inbox` to see where “notes” is now.",
    ],
    ["Stopped · destination verified", "Redo didn’t finish", "“notes” is now in `work`."],
    [
      "Unconfirmed · destination verified",
      "The app couldn’t tell if Redo worked",
      "“notes” is now in `work`.",
    ],
    [
      "Unconfirmed · unchanged",
      "The app couldn’t tell if Redo worked",
      "“notes” is still in `inbox`.",
    ],
    [
      "Server unreachable",
      "Redo is waiting for the server",
      "When the app reconnects, it’ll check whether “notes” moved to `work`.",
    ],
    [
      "No answer · no known disconnect",
      "The app couldn’t tell if Redo worked",
      "Look in `work` and `inbox` to see where “notes” is now.",
    ],
    ["Signed out", "Redo failed", "“notes” couldn’t be moved to `work` because you’re signed out."],
    [
      "Other Nest",
      "Redo failed",
      "“notes” couldn’t be moved to `work` because it came from outside this Nest.",
    ],
    [
      "Too old",
      "Redo failed",
      "“notes” couldn’t be moved to `work` because the app didn’t keep enough information about older changes.",
    ],
    [
      "Earlier change unfinished",
      "Redo failed",
      "“notes” couldn’t be moved to `work` because the previous action didn’t finish.",
    ],
    [
      "Nest not found",
      "Redo failed",
      "“notes” couldn’t be moved to `work` because the app can’t find the original Nest.",
    ],
    [
      "Change not found",
      "Redo failed",
      "“notes” couldn’t be moved to `work` because the app can’t find the original change.",
    ],
    [
      "Permanently deleted",
      "Redo failed",
      "“notes” couldn’t be moved because it was permanently deleted.",
    ],
    [
      "Files couldn’t be checked",
      "Redo failed",
      "“notes” couldn’t be moved to `work` because the app couldn’t tell whether the files had changed.",
    ],
    [
      "Invalid request",
      "Redo failed",
      "“notes” couldn’t be moved to `work` because the server rejected the request.",
    ],
    [
      "Folder missing",
      "Redo failed",
      "“notes” couldn’t be moved because the folder `work` no longer exists.",
    ],
    [
      "File in use",
      "Redo failed",
      "“notes” couldn’t be moved to `work` because `inbox/notes` is in use.",
    ],
    ["No known reason", "Redo failed", "“notes” couldn’t be moved to `work`."],
  ])("%s", (name, title, description) => {
    expect(CASES[name]("Redo", "move")).toEqual({ title, description });
  });
});

describe("Redo · rename", () => {
  it.each<[keyof typeof CASES, string, string]>([
    [
      "Files changed",
      "Redo failed",
      "“draft” couldn’t be renamed to “notes” because some files have changed since you changed the name back to “draft”.",
    ],
    ["Item gone", "Redo failed", "“draft” couldn’t be renamed because it no longer exists."],
    [
      "Name taken",
      "Redo failed",
      "“draft” couldn’t be renamed to “notes” because another item in the same folder already has that name.",
    ],
    [
      "Request never arrived",
      "Redo failed",
      "“draft” couldn’t be renamed to “notes” because the connection dropped before the request reached the server.",
    ],
    [
      "Still in place",
      "Redo failed",
      "The item is still called “draft” because the change to “notes” stopped partway.",
    ],
    [
      "Location unknown",
      "Redo didn’t finish",
      "Check whether the item is still called “draft” or is now called “notes”.",
    ],
    [
      "Still offline",
      "The connection dropped during Redo",
      "Once you’re back online, the app will check whether “draft” is now called “notes”.",
    ],
    [
      "Result unconfirmed",
      "The app couldn’t tell if Redo worked",
      "The connection dropped, so check whether the item is still called “draft” or is now called “notes”.",
    ],
    ["Stopped · destination verified", "Redo didn’t finish", "“draft” is now called “notes”."],
    [
      "Unconfirmed · destination verified",
      "The app couldn’t tell if Redo worked",
      "“draft” is now called “notes”.",
    ],
    [
      "Unconfirmed · unchanged",
      "The app couldn’t tell if Redo worked",
      "The item is still called “draft”.",
    ],
    [
      "Server unreachable",
      "Redo is waiting for the server",
      "When the app reconnects, it’ll check whether “draft” is now called “notes”.",
    ],
    [
      "No answer · no known disconnect",
      "The app couldn’t tell if Redo worked",
      "Check whether the item is still called “draft” or is now called “notes”.",
    ],
    [
      "Signed out",
      "Redo failed",
      "“draft” couldn’t be renamed to “notes” because you’re signed out.",
    ],
    [
      "Other Nest",
      "Redo failed",
      "“draft” couldn’t be renamed to “notes” because it came from outside this Nest.",
    ],
    [
      "Too old",
      "Redo failed",
      "“draft” couldn’t be renamed to “notes” because the app didn’t keep enough information about older changes.",
    ],
    [
      "Earlier change unfinished",
      "Redo failed",
      "“draft” couldn’t be renamed to “notes” because the previous action didn’t finish.",
    ],
    [
      "Nest not found",
      "Redo failed",
      "“draft” couldn’t be renamed to “notes” because the app can’t find the original Nest.",
    ],
    [
      "Change not found",
      "Redo failed",
      "“draft” couldn’t be renamed to “notes” because the app can’t find the original change.",
    ],
    [
      "Permanently deleted",
      "Redo failed",
      "“draft” couldn’t be renamed because it was permanently deleted.",
    ],
    [
      "Files couldn’t be checked",
      "Redo failed",
      "“draft” couldn’t be renamed to “notes” because the app couldn’t tell whether the files had changed.",
    ],
    [
      "Invalid request",
      "Redo failed",
      "“draft” couldn’t be renamed to “notes” because the server rejected the request.",
    ],
    ["No known reason", "Redo failed", "“draft” couldn’t be renamed to “notes”."],
  ])("%s", (name, title, description) => {
    expect(CASES[name]("Redo", "rename")).toEqual({ title, description });
  });
});

describe("Redo · trash", () => {
  it.each<[keyof typeof CASES, string, string]>([
    [
      "Files changed",
      "Redo failed",
      "“notes” couldn’t be moved to trash because some files have changed since you restored it.",
    ],
    ["Item gone", "Redo failed", "“notes” couldn’t be moved to trash because it no longer exists."],
    [
      "Request never arrived",
      "Redo failed",
      "“notes” couldn’t be moved to trash because the connection dropped before the request reached the server.",
    ],
    [
      "Still in place",
      "Redo failed",
      "“notes” is still in `work` because the move to trash stopped partway.",
    ],
    [
      "Location unknown",
      "Redo didn’t finish",
      "Check the trash and `work` to see where “notes” is now.",
    ],
    [
      "Still offline",
      "The connection dropped during Redo",
      "Once you’re back online, the app will check whether “notes” went back to trash.",
    ],
    [
      "Result unconfirmed",
      "The app couldn’t tell if Redo worked",
      "The connection dropped, so check the trash and `work` to see where “notes” is now.",
    ],
    ["Stopped · destination verified", "Redo didn’t finish", "“notes” is back in the trash."],
    [
      "Unconfirmed · destination verified",
      "The app couldn’t tell if Redo worked",
      "“notes” is back in the trash.",
    ],
    [
      "Unconfirmed · unchanged",
      "The app couldn’t tell if Redo worked",
      "“notes” is still in `work`.",
    ],
    [
      "Server unreachable",
      "Redo is waiting for the server",
      "When the app reconnects, it’ll check whether “notes” went back to trash.",
    ],
    [
      "No answer · no known disconnect",
      "The app couldn’t tell if Redo worked",
      "Check the trash and `work` to see where “notes” is now.",
    ],
    ["Signed out", "Redo failed", "“notes” couldn’t be moved to trash because you’re signed out."],
    [
      "Other Nest",
      "Redo failed",
      "“notes” couldn’t be moved to trash because it came from outside this Nest.",
    ],
    [
      "Too old",
      "Redo failed",
      "“notes” couldn’t be moved to trash because the app didn’t keep enough information about older changes.",
    ],
    [
      "Earlier change unfinished",
      "Redo failed",
      "“notes” couldn’t be moved to trash because the previous action didn’t finish.",
    ],
    [
      "Nest not found",
      "Redo failed",
      "“notes” couldn’t be moved to trash because the app can’t find the original Nest.",
    ],
    [
      "Change not found",
      "Redo failed",
      "“notes” couldn’t be moved to trash because the app can’t find the original change.",
    ],
    [
      "Permanently deleted",
      "Redo failed",
      "“notes” couldn’t be moved to trash because it was permanently deleted.",
    ],
    [
      "Files couldn’t be checked",
      "Redo failed",
      "“notes” couldn’t be moved to trash because the app couldn’t tell whether the files had changed.",
    ],
    [
      "Invalid request",
      "Redo failed",
      "“notes” couldn’t be moved to trash because the server rejected the request.",
    ],
    ["No known reason", "Redo failed", "“notes” couldn’t be moved to trash."],
  ])("%s", (name, title, description) => {
    expect(CASES[name]("Redo", "trash")).toEqual({ title, description });
  });
});

describe("Redo · restore", () => {
  it.each<[keyof typeof CASES, string, string]>([
    [
      "Files changed",
      "Redo failed",
      "“notes” couldn’t be restored to `work` because some files have changed since you moved it back to trash.",
    ],
    ["Item gone", "Redo failed", "“notes” couldn’t be restored because it no longer exists."],
    [
      "Name taken",
      "Redo failed",
      "“notes” couldn’t be restored to `work` because an item with that name already exists there.",
    ],
    [
      "No longer in the trash",
      "Redo failed",
      "“notes” couldn’t be restored because it’s no longer in the trash.",
    ],
    [
      "Request never arrived",
      "Redo failed",
      "“notes” couldn’t be restored to `work` because the connection dropped before the request reached the server.",
    ],
    [
      "Still in place",
      "Redo failed",
      "“notes” is still in the trash because the restore stopped partway.",
    ],
    [
      "Location unknown",
      "Redo didn’t finish",
      "Check `work` and the trash to see if “notes” was restored.",
    ],
    [
      "Still offline",
      "The connection dropped during Redo",
      "Once you’re back online, the app will check whether “notes” was restored to `work`.",
    ],
    [
      "Result unconfirmed",
      "The app couldn’t tell if Redo worked",
      "The connection dropped, so check `work` and the trash to see if “notes” was restored.",
    ],
    ["Stopped · destination verified", "Redo didn’t finish", "“notes” is back in `work`."],
    [
      "Unconfirmed · destination verified",
      "The app couldn’t tell if Redo worked",
      "“notes” is back in `work`.",
    ],
    [
      "Unconfirmed · unchanged",
      "The app couldn’t tell if Redo worked",
      "“notes” is still in the trash.",
    ],
    [
      "Server unreachable",
      "Redo is waiting for the server",
      "When the app reconnects, it’ll check whether “notes” was restored to `work`.",
    ],
    [
      "No answer · no known disconnect",
      "The app couldn’t tell if Redo worked",
      "Check `work` and the trash to see if “notes” was restored.",
    ],
    [
      "Signed out",
      "Redo failed",
      "“notes” couldn’t be restored to `work` because you’re signed out.",
    ],
    [
      "Other Nest",
      "Redo failed",
      "“notes” couldn’t be restored to `work` because it came from outside this Nest.",
    ],
    [
      "Too old",
      "Redo failed",
      "“notes” couldn’t be restored to `work` because the app didn’t keep enough information about older changes.",
    ],
    [
      "Earlier change unfinished",
      "Redo failed",
      "“notes” couldn’t be restored to `work` because the previous action didn’t finish.",
    ],
    [
      "Nest not found",
      "Redo failed",
      "“notes” couldn’t be restored to `work` because the app can’t find the original Nest.",
    ],
    [
      "Change not found",
      "Redo failed",
      "“notes” couldn’t be restored to `work` because the app can’t find the original change.",
    ],
    [
      "Permanently deleted",
      "Redo failed",
      "“notes” couldn’t be restored because it was permanently deleted.",
    ],
    [
      "Files couldn’t be checked",
      "Redo failed",
      "“notes” couldn’t be restored to `work` because the app couldn’t tell whether the files had changed.",
    ],
    [
      "Invalid request",
      "Redo failed",
      "“notes” couldn’t be restored to `work` because the server rejected the request.",
    ],
    [
      "Folder missing",
      "Redo failed",
      "“notes” couldn’t be restored because the folder `work` no longer exists.",
    ],
    [
      "Trash entry missing or unreadable",
      "Redo failed",
      "“notes” couldn’t be restored because the app couldn’t find it in the trash.",
    ],
    ["No known reason", "Redo failed", "“notes” couldn’t be restored to `work`."],
  ])("%s", (name, title, description) => {
    expect(CASES[name]("Redo", "restore")).toEqual({ title, description });
  });
});

describe("Other locations, incomplete copies, and Replace", () => {
  it.each<[string, UndoLabel, UndoPlaces, string, string]>([
    [
      "Found elsewhere",
      "Undo",
      { item: inNest("archive/notes") },
      "Undo didn’t finish",
      "“notes” is now at `archive/notes`.",
    ],
    [
      "Found elsewhere",
      "Redo",
      { item: inNest("archive/notes") },
      "Redo didn’t finish",
      "“notes” is now at `archive/notes`.",
    ],
    [
      "Found in the trash after a move",
      "Undo",
      { item: inTrash },
      "Undo didn’t finish",
      "“notes” is in the trash.",
    ],
    [
      "Found in the trash after a move",
      "Redo",
      { item: inTrash },
      "Redo didn’t finish",
      "“notes” is in the trash.",
    ],
    [
      "Stopped while copying",
      "Undo",
      { item: inNest("work/notes"), leftover: "inbox/notes" },
      "Undo didn’t finish",
      "The complete copy of “notes” is still in `work`, and an incomplete copy is in `inbox`.",
    ],
    [
      "Stopped while removing the original",
      "Undo",
      { item: inNest("inbox/notes"), leftover: "work/notes" },
      "Undo didn’t finish",
      "The complete copy of “notes” is back in `inbox`, and an incomplete copy is in `work`.",
    ],
    [
      "Stopped while copying",
      "Redo",
      { item: inNest("inbox/notes"), leftover: "work/notes" },
      "Redo didn’t finish",
      "The complete copy of “notes” is still in `inbox`, and an incomplete copy is in `work`.",
    ],
    [
      "Stopped while removing the original",
      "Redo",
      { item: inNest("work/notes"), leftover: "inbox/notes" },
      "Redo didn’t finish",
      "The complete copy of “notes” is in `work`, and an incomplete copy is in `inbox`.",
    ],
    [
      "Replace · item still in the trash",
      "Undo",
      { item: inNest("inbox/notes"), replaced: inTrash },
      "Undo didn’t finish",
      "“notes” is back in `inbox`, but the item it replaced is still in the trash.",
    ],
    [
      "Replace · first step only",
      "Redo",
      { item: inNest("inbox/notes"), replaced: inTrash },
      "Redo didn’t finish",
      "The original item in `work` went to trash, but “notes” is still in `inbox`.",
    ],
    [
      "Move with Replace · stopped while copying",
      "Redo",
      { item: inNest("inbox/notes"), leftover: "work/notes", replaced: inTrash },
      "Redo didn’t finish",
      "The original item in `work` went to trash, the complete copy of “notes” is still in `inbox`, and an incomplete copy is in `work`.",
    ],
    [
      "Move with Replace · stopped while removing the original",
      "Undo",
      { item: inNest("inbox/notes"), leftover: "work/notes", replaced: inTrash },
      "Undo didn’t finish",
      "The complete copy of “notes” is back in `inbox`, an incomplete copy is in `work`, and the item “notes” replaced is still in the trash.",
    ],
  ])("%s · %s", (_, label, places, title, description) => {
    const { move } = changes;
    const stop = undoFailedText({ code: "incomplete" }, move, label, true, places);
    expect(stop).toEqual({ title, description });
    expect(undoUnconfirmedText(move, label, true, places)).toEqual({
      title: `The app couldn’t tell if ${label} worked`,
      description,
    });
  });

  it.each<[UndoLabel, string]>([
    [
      "Undo",
      "The original item couldn’t be put back at `work/notes` because the app couldn’t find one of the items in the trash.",
    ],
    [
      "Redo",
      "The app couldn’t replace `work/notes` because it couldn’t find one of the items in the trash.",
    ],
  ])("Replace · trash entry missing · %s", (label, description) => {
    expect(undoFailedText({ code: "not-in-trash" }, changes.move, label, true)).toEqual({
      title: `${label} failed`,
      description,
    });
  });

  it.each<[string, UndoLabel, UndoPlaces, string]>([
    [
      "copying",
      "Undo",
      { item: inNest("work/notes"), leftover: "work/draft" },
      "The complete copy is still called “notes”, and “draft” is an incomplete copy.",
    ],
    [
      "removing the original",
      "Undo",
      { item: inNest("work/draft"), leftover: "work/notes" },
      "The complete copy is called “draft” again, and “notes” is an incomplete copy.",
    ],
    [
      "copying",
      "Redo",
      { item: inNest("work/draft"), leftover: "work/notes" },
      "The complete copy is still called “draft”, and “notes” is an incomplete copy.",
    ],
    [
      "removing the original",
      "Redo",
      { item: inNest("work/notes"), leftover: "work/draft" },
      "The complete copy is now called “notes”, and “draft” is an incomplete copy.",
    ],
  ])("names both copies when a rename stops while %s · %s", (_, label, places, description) => {
    const { rename } = changes;
    expect(undoFailedText({ code: "incomplete" }, rename, label, false, places)).toEqual({
      title: `${label} didn’t finish`,
      description,
    });
    expect(undoUnconfirmedText(rename, label, true, places).description).toBe(description);
  });

  it.each<[UndoLabel, "trash" | "restore", string]>([
    [
      "Undo",
      "restore",
      "“notes” is back in the trash, but the item it replaced is still in the trash.",
    ],
    [
      "Redo",
      "trash",
      "“notes” is back in the trash, but the item it replaced is still in the trash.",
    ],
    [
      "Redo",
      "restore",
      "The original item in `work` went to trash, but “notes” is still in the trash.",
    ],
    [
      "Undo",
      "trash",
      "The original item in `work` went to trash, but “notes” is still in the trash.",
    ],
  ])(
    "names both items in the trash when a restore with Replace stops after the first step · %s · %s",
    (label, kind, description) => {
      const places = { item: inTrash, replaced: inTrash };
      expect(undoFailedText({ code: "incomplete" }, changes[kind], label, true, places)).toEqual({
        title: `${label} didn’t finish`,
        description,
      });
      expect(undoUnconfirmedText(changes[kind], label, true, places).description).toBe(description);
    },
  );

  it("reports that the item being restored is still in the trash when Redo stops during Replace", () => {
    const places = { item: inNest("work/notes"), replaced: inTrash };
    const stop = undoFailedText({ code: "incomplete" }, changes.restore, "Redo", true, places);
    expect(stop).toEqual(CASES["Still in place"]("Redo", "restore"));
  });

  it("uses the Nest’s display name for its top folder", () => {
    const top = { ...changes.move, from: "notes" };
    expect(undoFailedText({ code: "internal-error" }, top, "Undo").description).toBe(
      "“notes” couldn’t be moved back to Personal.",
    );
  });

  it("uses the name shown before the click when a move also renames the item", () => {
    const numbered = { ...changes.move, to: "work/notes 2" };
    const text = (label: UndoLabel) =>
      undoFailedText({ code: "internal-error" }, numbered, label).description;
    expect(text("Undo")).toBe("“notes 2” couldn’t be moved back to `inbox`.");
    expect(text("Redo")).toBe("“notes” couldn’t be moved to `work`.");
  });

  it("includes Core’s reason unless it’s blank or internal", () => {
    const start = "“notes” couldn’t be moved back to `inbox`";
    const text = (message: string) =>
      failed({ code: "refused", message })("Undo", "move").description;
    expect(text("Unable to undo: `inbox` can't be read.")).toBe(
      `${start} because \`inbox\` can't be read.`,
    );
    expect(text("Unable to undo: Nido can't read it.")).toBe(
      `${start} because Nido can't read it.`,
    );
    expect(text("Unable to undo: The disk is full.")).toBe(`${start} because the disk is full.`);
    expect(text("Unable to read `inbox`.")).toBe(`${start}. Unable to read \`inbox\`.`);
    expect(text(" ")).toBe(`${start}.`);
  });
});

describe("Uploads that replace files or folders", () => {
  const one: OriginalChange = {
    kind: "upload",
    path: "inbox/budget.xlsx",
    several: false,
    nestName,
  };
  const several: OriginalChange = { kind: "upload", path: "inbox", several: true, nestName };
  const at = inNest("inbox/budget.xlsx");
  const say = (error: UndoFailure, change: OriginalChange, label: UndoLabel, places?: UndoPlaces) =>
    undoFailedText(error, change, label, false, places).description;

  it("identifies which items couldn’t be restored and why", () => {
    const changed = { code: "changed" };
    expect(say(changed, one, "Undo")).toBe(
      "The original “budget.xlsx” couldn’t be restored to `inbox` because some files have changed since the upload.",
    );
    expect(say(changed, one, "Redo")).toBe(
      "The uploaded copy of “budget.xlsx” couldn’t be restored to `inbox` because some files have changed since you undid the upload.",
    );
    expect(say(changed, several, "Undo")).toBe(
      "The original items couldn’t be restored to `inbox` because some files have changed since the upload.",
    );
    expect(say({ code: "changed", cause: "item-gone" }, one, "Undo")).toBe(
      "The original “budget.xlsx” couldn’t be restored to `inbox` because an item from the upload no longer exists.",
    );
    expect(say({ code: "changed", cause: "item-gone" }, one, "Redo")).toBe(
      "The uploaded copy of “budget.xlsx” couldn’t be restored to `inbox` because the original no longer exists.",
    );
    expect(say({ code: "changed", cause: "item-gone" }, several, "Redo")).toBe(
      "The uploaded items couldn’t be restored to `inbox` because one of the original items no longer exists.",
    );
    expect(say({ code: "not-in-trash", cause: "deleted" }, one, "Undo")).toBe(
      "The original item couldn’t be put back at `inbox/budget.xlsx` because the app couldn’t find one of the items in the trash.",
    );
    expect(say({ code: "not-in-trash" }, several, "Undo")).toBe(
      "The original items couldn’t be restored to `inbox` because the app couldn’t find one of the items in the trash.",
    );
  });

  it("shows where the items are or where to check when Undo or Redo stops partway", () => {
    const stop = { code: "incomplete" };
    const both = { item: inTrash, replaced: inTrash };
    expect(say(stop, one, "Undo", both)).toBe(
      "The uploaded copy of “budget.xlsx” went to trash, but the original is still in the trash.",
    );
    expect(say(stop, one, "Redo", both)).toBe(
      "The original “budget.xlsx” went to trash, but the uploaded copy is still in the trash.",
    );
    expect(say(stop, one, "Undo", { item: inTrash, replaced: at })).toBe(
      "The original “budget.xlsx” is back in `inbox`.",
    );
    expect(say(stop, one, "Undo", { item: at, replaced: inTrash })).toBe(
      "The original “budget.xlsx” is still in the trash because the restore stopped partway.",
    );
    expect(say(stop, several, "Undo")).toBe(
      "Check `inbox` and the trash to see if the original items were restored.",
    );
  });

  it("names the items the app will check for when it reconnects", () => {
    expect(undoOfflineText(one, "Undo", "dropped").description).toBe(
      "Once you’re back online, the app will check whether the original “budget.xlsx” was restored to `inbox`.",
    );
    expect(undoOfflineText({ ...several, path: "." }, "Redo", "unreachable").description).toBe(
      "When the app reconnects, it’ll check whether the uploaded items were restored to Personal.",
    );
  });
});
