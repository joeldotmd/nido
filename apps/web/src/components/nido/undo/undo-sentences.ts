import type { UndoCause, UndoItemPlace, UndoPlaces } from "@nido/core/content-contract";
import { baseName, parentPath } from "@/lib/nest-path";
import { reasonSentence } from "../reason-sentence";

// Progress and error messages for Undo and Redo. A successful action reuses the original change’s
// wording with the direction reversed.

export type UndoLabel = "Undo" | "Redo";

/**
 * Keep the original names and paths in the same order for both buttons. The label determines the
 * direction, and `path` gives the item’s location outside the trash.
 */
export type OriginalChange = { nestName: string } & (
  | { kind: "move"; from: string; to: string }
  | { kind: "rename"; from: string; to: string }
  /** The page title can change without renaming its folder. */
  | { kind: "title"; from: string; to: string }
  | { kind: "trash"; path: string }
  | { kind: "restore"; path: string }
  /** `path` identifies the copy, not the original. */
  | { kind: "copy"; path: string }
  /**
   * For one replacement, `path` identifies the original item. When `several` is true, `path`
   * identifies the upload destination instead.
   */
  | { kind: "upload"; path: string; several: boolean }
);
type PathChange = Extract<OriginalChange, { path: string }>;

/** Progress text for an undo or redo that’s still running after 1s. */
export const undoingText = (label: UndoLabel) =>
  label === "Undo" ? "Undoing change" : "Redoing change";

const code = (path: string) => `\`${path}\``;
const quoted = (path: string) => `“${baseName(path)}”`;

const capitalized = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** Use the Nest’s display name when the parent path is `.`. */
function folderOf(path: string, nestName: string): string {
  const parent = parentPath(path);
  return parent === "." ? nestName : code(parent);
}

/**
 * Use the item’s parent folder unless `path` already names the upload destination. At the Nest
 * root, use its display name.
 */
function homeOf(change: PathChange): string {
  if (change.kind !== "upload" || !change.several) return folderOf(change.path, change.nestName);
  return change.path === "." ? change.nestName : code(change.path);
}

const isSeveral = (change: OriginalChange) => change.kind === "upload" && change.several;

const isRename = (
  change: OriginalChange,
): change is Extract<OriginalChange, { kind: "rename" | "title" }> =>
  change.kind === "rename" || change.kind === "title";

/** A move can also rename the item. Use the name the person saw just before pressing the button. */
function shownName(change: OriginalChange, label: UndoLabel): string {
  if (change.kind === "upload") {
    // Both items have the same name. Identify the one that Undo or Redo would restore.
    const undo = label === "Undo";
    if (change.several) return `the ${undo ? "original" : "uploaded"} items`;
    return `the ${undo ? "original" : "uploaded copy of"} ${quoted(change.path)}`;
  }
  if ("path" in change) return quoted(change.path);
  return nameIn(change, label === "Undo" ? "to" : "from");
}

/** Quote the full title, including any slashes. For a file path, quote only the last component. */
const nameIn = (change: Extract<OriginalChange, { from: string }>, side: "from" | "to") =>
  change.kind === "title" ? `“${change[side]}”` : quoted(change[side]);

/**
 * Undoing a move to trash and redoing a restore both bring the item back. For uploads, Undo
 * restores the originals and Redo restores the uploaded items.
 */
export const restores = (kind: PathChange["kind"], label: UndoLabel) =>
  kind === "upload" || (kind === "trash") === (label === "Undo");

/**
 * Undo moves a new copy to trash for the first time. Reserve “back to trash” for items restored
 * from there.
 */
const backTo = (change: PathChange, label: UndoLabel) =>
  label === "Undo" && change.kind !== "copy" ? "back to" : "to";

/** Undo returns the item to its original folder. Redo sends it to the original destination. */
function destination(change: Extract<OriginalChange, { from: string }>, label: UndoLabel): string {
  return folderOf(label === "Undo" ? change.from : change.to, change.nestName);
}

/** Each toast has a title and, when needed, one sentence below it. */
export type UndoMessage = { title: string; description?: string };

export const failedTitle = (label: UndoLabel) => `${label} failed`;
const unfinishedTitle = (label: UndoLabel) => `${label} didn’t finish`;
const unconfirmedTitle = (label: UndoLabel) => `The app couldn’t tell if ${label} worked`;

/**
 * Name the item and the action that failed. Use `short` when the reason already names the
 * destination or the destination doesn’t matter.
 */
function couldnt(change: OriginalChange, label: UndoLabel, short = false): string {
  const undo = label === "Undo";
  const start = `${shownName(change, label)} couldn’t be`;
  switch (change.kind) {
    case "move":
      if (short) return `${start} moved`;
      return `${start} moved ${undo ? "back to" : "to"} ${destination(change, label)}`;
    case "rename":
    case "title":
      if (short) return `${start} renamed`;
      return `${start} renamed ${undo ? "back to" : "to"} ${nameIn(change, undo ? "from" : "to")}`;
    case "trash":
    case "restore":
    case "copy":
    case "upload":
      if (restores(change.kind, label)) {
        return short ? `${start} restored` : `${start} restored to ${homeOf(change)}`;
      }
      return `${start} moved ${short ? "to" : backTo(change, label)} trash`;
  }
}

/** Return the clause that follows “the app will check whether”. */
function willHave(change: OriginalChange, label: UndoLabel): string {
  const undo = label === "Undo";
  const name = shownName(change, label);
  switch (change.kind) {
    case "move":
      return `${name} moved ${undo ? "back to" : "to"} ${destination(change, label)}`;
    case "rename":
    case "title":
      return undo
        ? `${name} changed back to ${nameIn(change, "from")}`
        : `${name} is now called ${nameIn(change, "to")}`;
    case "trash":
    case "restore":
    case "copy":
    case "upload":
      return restores(change.kind, label)
        ? `${name} ${isSeveral(change) ? "were" : "was"} restored to ${homeOf(change)}`
        : `${name} went ${change.kind === "copy" ? "to" : "back to"} trash`;
  }
}

/**
 * Use `dropped` only for a connection lost during this action. Otherwise, say the app can’t reach
 * the server.
 */
export type LostContact = "dropped" | "unreachable";

/** Explain what the app will check when it reconnects, leaving the outcome open. */
export function undoOfflineText(
  change: OriginalChange,
  label: UndoLabel,
  contact: LostContact,
): UndoMessage {
  const what = willHave(change, label);
  return contact === "dropped"
    ? {
        title: `The connection dropped during ${label}`,
        description: `Once you’re back online, the app will check whether ${what}.`,
      }
    : {
        title: `${label} is waiting for the server`,
        description: `When the app reconnects, it’ll check whether ${what}.`,
      };
}

/** Use only when the server confirms that the request never arrived. */
export const undoNotReceivedText = (change: OriginalChange, label: UndoLabel): UndoMessage => ({
  title: failedTitle(label),
  description: `${capitalized(couldnt(change, label))} because the connection dropped before the request reached the server.`,
});

/**
 * When Redo repeats a restore with Replace, the first step moves the existing item to trash. The
 * server reports that item under `item` and the one being restored under `replaced`.
 */
function placeOfItem(
  change: OriginalChange,
  label: UndoLabel,
  places: UndoPlaces | undefined,
): UndoItemPlace | null {
  const isSwapped =
    "path" in change && restores(change.kind, label) && places?.replaced !== undefined;
  return (isSwapped ? places.replaced : places?.item) ?? null;
}

/**
 * `there` means the item reached the intended destination, `still` means it stayed at the starting
 * point, and `elsewhere` means it’s at another known location.
 */
function whereabouts(
  change: OriginalChange,
  label: UndoLabel,
  item: UndoItemPlace,
): "there" | "still" | "elsewhere" {
  if ("path" in change) {
    if (item.in === "nest" && item.path !== change.path) return "elsewhere";
    return (item.in === "nest") === restores(change.kind, label) ? "there" : "still";
  }
  if (item.in === "trash") return "elsewhere";
  const [start, end] = label === "Undo" ? [change.to, change.from] : [change.from, change.to];
  return item.path === end ? "there" : item.path === start ? "still" : "elsewhere";
}

/** Report the new name or location without implying that every step finished. */
function thereText(change: OriginalChange, label: UndoLabel): string {
  const undo = label === "Undo";
  const name = shownName(change, label);
  switch (change.kind) {
    case "move":
      return `${name} is ${undo ? "back" : "now"} in ${destination(change, label)}`;
    case "rename":
    case "title":
      return undo
        ? `${name} is called ${nameIn(change, "from")} again`
        : `${name} is now called ${nameIn(change, "to")}`;
    case "trash":
    case "restore":
    case "copy":
    case "upload":
      return restores(change.kind, label)
        ? `${name} is back in ${homeOf(change)}`
        : `${name} is ${change.kind === "copy" ? "" : "back "}in the trash`;
  }
}

/** Describe the item’s unchanged name or location. */
function stillText(change: OriginalChange, label: UndoLabel): string {
  const name = shownName(change, label);
  if (isRename(change)) {
    return `The item is still called ${name}`;
  }
  if (change.kind === "move") {
    return `${name} is still in ${destination(change, label === "Undo" ? "Redo" : "Undo")}`;
  }
  const folder = homeOf(change);
  return `${name} is still in ${restores(change.kind, label) ? "the trash" : folder}`;
}

/** Return the clause after “because” that identifies the step that stopped. */
function stoppedText(change: OriginalChange, label: UndoLabel): string {
  const back = label === "Undo" ? "back to" : "to";
  switch (change.kind) {
    case "move":
      return `the move ${back} ${destination(change, label)} stopped partway`;
    case "rename":
    case "title":
      return `the change ${back} ${nameIn(change, label === "Undo" ? "from" : "to")} stopped partway`;
    case "trash":
    case "restore":
    case "copy":
    case "upload":
      return restores(change.kind, label)
        ? "the restore stopped partway"
        : `the move ${backTo(change, label)} trash stopped partway`;
  }
}

/**
 * If a move or rename leaves an incomplete copy, name both copies. If a move or restore with
 * Replace leaves an item in the trash, mention it too. Return `null` when only one item needs
 * naming.
 */
function bothText(
  change: OriginalChange,
  label: UndoLabel,
  where: "there" | "still" | "elsewhere",
  { item, leftover, replaced }: UndoPlaces,
): string | null {
  if (where === "elsewhere") return null;
  const undo = label === "Undo";
  const name = shownName(change, label);
  const replacedStays = "but the item it replaced is still in the trash";
  if ("path" in change) {
    if (replaced?.in !== "trash" || item?.in !== "trash") return null;
    if (change.kind === "upload") {
      const other = shownName(change, undo ? "Redo" : "Undo");
      return `${other} went to trash, but the ${undo ? "original" : "uploaded copy"} is still in the trash.`;
    }
    if (change.kind === "copy" && undo) {
      return `${name} and the item it replaced are both in the trash.`;
    }
    return restores(change.kind, label)
      ? `The original item in ${homeOf(change)} went to trash, but ${stillText(change, label)}.`
      : `${thereText(change, label)}, ${replacedStays}.`;
  }
  if (isRename(change)) {
    if (leftover === undefined) return null;
    const other = nameIn(change, undo ? "from" : "to");
    const [whole, copy] =
      where === "still"
        ? [`still called ${name}`, other]
        : [undo ? `called ${other} again` : `now called ${other}`, name];
    return `The complete copy is ${whole}, and ${copy} is an incomplete copy.`;
  }
  const start = destination(change, undo ? "Redo" : "Undo");
  const end = destination(change, label);
  if (leftover !== undefined) {
    const [whole, copy] =
      where === "still" ? [`still in ${start}`, end] : [`${undo ? "back in" : "in"} ${end}`, start];
    if (replaced?.in === "trash" && undo && where === "there") {
      return `The complete copy of ${name} is ${whole}, an incomplete copy is in ${copy}, and the item ${name} replaced is still in the trash.`;
    }
    if (replaced?.in === "trash" && !undo && where === "still") {
      return `The original item in ${end} went to trash, the complete copy of ${name} is ${whole}, and an incomplete copy is in ${copy}.`;
    }
    return `The complete copy of ${name} is ${whole}, and an incomplete copy is in ${copy}.`;
  }
  if (replaced?.in !== "trash") return null;
  if (undo && where === "there") return `${thereText(change, label)}, ${replacedStays}.`;
  if (!undo && where === "still") {
    return `The original item in ${end} went to trash, but ${stillText(change, label)}.`;
  }
  return null;
}

/** Tell the person where to look when the app can’t verify the item’s name or location. */
function lookText(change: OriginalChange, label: UndoLabel, dropped: boolean): string {
  const undo = label === "Undo";
  const name = shownName(change, label);
  const say = (look: string) =>
    dropped ? `The connection dropped, so ${look}.` : `${capitalized(look)}.`;
  if (change.kind === "move") {
    const both = `${destination(change, label)} and ${destination(change, undo ? "Redo" : "Undo")}`;
    return undo && dropped
      ? say(`check ${both} to see if ${name} moved back`)
      : say(`look in ${both} to see where ${name} is now`);
  }
  if (change.kind === "title") {
    const changed = `check whether the page title changed ${undo ? "back to" : "to"} ${nameIn(change, undo ? "from" : "to")}`;
    return say(dropped ? changed : `${changed} or is still ${name}`);
  }
  if (change.kind === "rename") {
    if (!undo) {
      return say(
        `check whether the item is still called ${name} or is now called ${nameIn(change, "to")}`,
      );
    }
    return dropped
      ? say(`check if ${name} is called ${nameIn(change, "from")} again`)
      : say(
          `check whether the item is still called ${name} or has its old name, ${nameIn(change, "from")}`,
        );
  }
  const folder = homeOf(change);
  const was = isSeveral(change) ? "were" : "was";
  return restores(change.kind, label)
    ? say(`check ${folder} and the trash to see if ${name} ${was} restored`)
    : say(`check the trash and ${folder} to see where ${name} is now`);
}

/**
 * Return the location message, or `null` if the location is unknown. Set `isUnchanged` only if the
 * item stayed put and there’s no partial move to explain.
 */
function foundText(change: OriginalChange, label: UndoLabel, places: UndoPlaces | undefined) {
  // The folder path alone can’t tell us which title the page has.
  if (change.kind === "title") return null;
  const item = placeOfItem(change, label, places);
  if (!places || !item) return null;
  const where = whereabouts(change, label, item);
  const both = bothText(change, label, where, places);
  if (both !== null) return { text: capitalized(both), isUnchanged: false };
  if (where === "there") {
    return { text: `${capitalized(thereText(change, label))}.`, isUnchanged: false };
  }
  if (where === "still") {
    return { text: `${capitalized(stillText(change, label))}.`, isUnchanged: true };
  }
  const at = item.in === "trash" ? "is in the trash" : `is now at ${code(item.path)}`;
  return { text: `${capitalized(shownName(change, label))} ${at}.`, isUnchanged: false };
}

function incompleteText(
  change: OriginalChange,
  label: UndoLabel,
  places: UndoPlaces | undefined,
): UndoMessage {
  const found = foundText(change, label, places);
  if (found?.isUnchanged) {
    return {
      title: failedTitle(label),
      description: `${capitalized(stillText(change, label))} because ${stoppedText(change, label)}.`,
    };
  }
  return {
    title: unfinishedTitle(label),
    description: found?.text ?? lookText(change, label, false),
  };
}

/**
 * The item’s location can be known even when the outcome is unclear. If the lookup fails, mention a
 * dropped connection only when `dropped` is true.
 */
export const undoUnconfirmedText = (
  change: OriginalChange,
  label: UndoLabel,
  dropped: boolean,
  places?: UndoPlaces,
): UndoMessage => ({
  title: unconfirmedTitle(label),
  description: foundText(change, label, places)?.text ?? lookText(change, label, dropped),
});

function changedText(change: OriginalChange, label: UndoLabel): string {
  const undo = label === "Undo";
  if (change.kind === "title") {
    return `${couldnt(change, label)} because the app couldn’t match the page to its saved title and folder name.`;
  }
  const since = () => {
    switch (change.kind) {
      case "move":
        return undo ? "the move" : `you moved it back to ${destination(change, "Undo")}`;
      case "rename":
        return undo ? "the rename" : `you changed the name back to ${nameIn(change, "from")}`;
      case "trash":
        return undo ? "you moved it to trash" : "you restored it";
      case "restore":
        return undo ? "you restored it" : "you moved it back to trash";
      case "copy":
        return undo ? "you made the copy" : "you undid the copy";
      case "upload":
        return undo ? "the upload" : "you undid the upload";
    }
  };
  return `${couldnt(change, label)} because some files have changed since ${since()}.`;
}

function goneText(change: OriginalChange, label: UndoLabel): string {
  const undo = label === "Undo";
  // The missing item is one the action would move to trash before restoring the other item.
  if (change.kind === "upload") {
    const original = change.several ? "one of the original items" : "the original";
    const gone = undo ? "an item from the upload" : original;
    return `${couldnt(change, label)} because ${gone} no longer exists.`;
  }
  const what =
    change.kind === "move" && undo
      ? `${couldnt(change, label, true)} back`
      : couldnt(change, label, !(isRename(change) && undo));
  return `${what} because it no longer exists.`;
}

function notInTrashText(
  change: OriginalChange,
  label: UndoLabel,
  cause: UndoCause | undefined,
  replaced: boolean,
): string {
  if (isSeveral(change)) {
    return `${couldnt(change, label)} because the app couldn’t find one of the items in the trash.`;
  }
  if (
    replaced ||
    change.kind === "upload" ||
    !("path" in change) ||
    !restores(change.kind, label)
  ) {
    const at = code("path" in change ? change.path : change.to);
    return label === "Undo"
      ? `The original item couldn’t be put back at ${at} because the app couldn’t find one of the items in the trash.`
      : `The app couldn’t replace ${at} because it couldn’t find one of the items in the trash.`;
  }
  if (cause === "item-gone") return goneText(change, label);
  const why =
    cause === "restored"
      ? "it’s no longer in the trash"
      : cause === "deleted"
        ? "it was permanently deleted"
        : "the app couldn’t find it in the trash";
  return `${couldnt(change, label, true)} because ${why}.`;
}

function unfinishedText(change: OriginalChange, label: UndoLabel): string {
  if (label === "Redo") return "the previous action didn’t finish";
  return {
    move: "the original move didn’t go through",
    rename: "the original name change didn’t go through",
    title: "the original name change didn’t go through",
    trash: "the original move to trash didn’t go through",
    restore: "the original restore didn’t finish",
    copy: "the copy didn’t finish",
    upload: "the upload didn’t finish",
  }[change.kind];
}

/**
 * Join Core’s reason to the action with “because” unless the reason still starts with “Unable to”
 * and needs its own sentence.
 */
function withReason(what: string, message: string): string {
  const reason = reasonSentence(message);
  if (reason.startsWith("Unable to ")) return `${what}. ${reason}`;
  const isName = /^Nido\b/.test(reason);
  return `${what} because ${isName ? reason : `${reason.charAt(0).toLowerCase()}${reason.slice(1)}`}`;
}

export type UndoFailure = {
  code: string;
  message?: string;
  cause?: UndoCause;
  damagedFile?: string;
};

/** The short title when an earlier undo is in the way. */
function couldntTitle(change: OriginalChange, label: UndoLabel): string {
  const undo = label === "Undo";
  const name = shownName(change, label);
  switch (change.kind) {
    case "move":
      return `Couldn’t move ${name}${undo ? " back" : ""}`;
    case "rename":
    case "title":
      return `Couldn’t rename ${name}${undo ? " back" : ""}`;
    case "trash":
    case "restore":
    case "copy":
    case "upload":
      return restores(change.kind, label)
        ? `Couldn’t restore ${name}`
        : `Couldn’t move ${name} ${backTo(change, label)} trash`;
  }
}

/** The original change went through, so say what to do about the earlier undo. */
const earlierUndoText = (
  { damagedFile }: UndoFailure,
  change: OriginalChange,
  label: UndoLabel,
): UndoMessage => ({
  title: couldntTitle(change, label),
  description:
    damagedFile === undefined
      ? "An earlier undo didn’t finish. Run `nido recover`, then try again."
      : `An earlier undo’s file is damaged. Delete ${code(damagedFile)}, then try again.`,
});

function failedText(
  error: UndoFailure,
  change: OriginalChange,
  label: UndoLabel,
  replaced: boolean,
): string {
  const because = (why: string, short = false) =>
    `${couldnt(change, label, short)} because ${why}.`;
  switch (error.code) {
    case "changed":
      if (error.cause === "item-gone") return goneText(change, label);
      if (error.cause === "not-checked") {
        return because("the app couldn’t tell whether the files had changed");
      }
      return changedText(change, label);
    case "not-in-trash":
      return notInTrashText(change, label, error.cause, replaced);
    case "deleted":
      return because("it was permanently deleted", true);
    case "not-signed-in":
      return because("you’re signed out");
    case "other-nest":
      return because("it came from outside this Nest");
    case "too-old":
      return because("the app didn’t keep enough information about older changes");
    case "unfinished":
      return because(unfinishedText(change, label));
    case "nest-not-found":
      return because("the app can’t find the original Nest");
    case "not-found":
      return because("the app can’t find the original change");
    case "invalid-request":
      return because("the server rejected the request");
  }
  if (error.cause === "name-taken") {
    return because(
      isRename(change)
        ? "another item in the same folder already has that name"
        : "an item with that name already exists there",
    );
  }
  if (error.cause === "folder-missing") {
    const folder = "path" in change ? homeOf(change) : destination(change, label);
    return because(`the folder ${folder} no longer exists`, true);
  }
  // Keep internal error details out of the toast. Use the same fallback as for an empty message.
  const message = error.code === "internal-error" ? "" : (error.message?.trim() ?? "");
  const what = couldnt(change, label);
  return message === "" ? `${what}.` : withReason(what, message);
}

/**
 * Why Core or the API refused or stopped it. A refusal without a sentence of its own here keeps
 * Core’s reason, such as a file in use.
 */
export const undoFailedText = (
  error: UndoFailure,
  change: OriginalChange,
  label: UndoLabel,
  replaced = false,
  places?: UndoPlaces,
): UndoMessage => {
  if (error.code === "incomplete") return incompleteText(change, label, places);
  if (error.cause === "earlier-undo") return earlierUndoText(error, change, label);
  return {
    title: failedTitle(label),
    description: capitalized(failedText(error, change, label, replaced)),
  };
};

/**
 * Leave the message open if the action stopped partway or the person needs to sign in, move the
 * item themselves, or deal with an earlier undo first.
 */
export const undoFailureStays = ({ code: errorCode, cause }: UndoFailure): boolean =>
  cause === "earlier-undo" || ["incomplete", "not-signed-in", "other-nest"].includes(errorCode);
