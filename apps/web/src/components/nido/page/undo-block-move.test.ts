import { Editor } from "@tiptap/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pageExtensions } from "./page-schema";
import { FROM_CORE } from "./page-typing";
import { undoWithKeys } from "./undo-block-move";

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
  vi.unstubAllGlobals();
});

function onPlatform(platform: string) {
  vi.stubGlobal("navigator", { platform, userAgent: platform });
}

/** Register two moves and record the order in which they're undone. */
function withTwoMoves() {
  const page = new Editor({ extensions: pageExtensions(), content: "<p>One</p>" });
  editor = page;
  const undone: string[] = [];
  const stopOlder = undoWithKeys(page, () => undone.push("older"));
  // Reloading the page after a move shouldn't clear the undo history.
  page.view.dispatch(page.state.tr.insertText("Two", 1).setMeta(FROM_CORE, true));
  const stopNewer = undoWithKeys(page, () => undone.push("newer"));
  const press = (keys: KeyboardEventInit) => {
    const event = new KeyboardEvent("keydown", { key: "z", cancelable: true, ...keys });
    page.view.dom.dispatchEvent(event);
  };
  return { page, undone, stopOlder, stopNewer, press };
}

describe("keyboard shortcuts for undoing block moves", () => {
  it("undoes each move once, newest first", () => {
    onPlatform("Linux x86_64");
    const { undone, press } = withTwoMoves();
    press({ ctrlKey: true });
    expect(undone).toEqual(["newer"]);
    press({ ctrlKey: true });
    press({ ctrlKey: true });
    expect(undone).toEqual(["newer", "older"]);
  });

  it("skips a move already undone from the notification", () => {
    onPlatform("Linux x86_64");
    const { undone, stopNewer, press } = withTwoMoves();
    stopNewer();
    press({ ctrlKey: true });
    expect(undone).toEqual(["older"]);
  });

  it("returns the undo shortcut to the editor after a local edit", () => {
    onPlatform("Linux x86_64");
    const { page, undone, press } = withTwoMoves();
    page.view.dispatch(page.state.tr.insertText("Three", 1));
    press({ ctrlKey: true });
    expect(undone).toEqual([]);
  });

  it("undoing a move from an older notification still lets Ctrl+Z undo newer moves in reverse order", () => {
    onPlatform("Linux x86_64");
    const { page, undone, stopOlder, press } = withTwoMoves();
    page.view.dispatch(page.state.tr.insertText("Three", 1));
    undoWithKeys(page, () => undone.push("third"));
    stopOlder();
    undoWithKeys(page, () => undone.push("fourth"));
    press({ ctrlKey: true });
    expect(undone).toEqual(["fourth"]);
    press({ ctrlKey: true });
    expect(undone).toEqual(["fourth", "third"]);
  });

  it("does nothing if the page closed during the move", () => {
    const page = new Editor({ extensions: pageExtensions(), content: "<p>One</p>" });
    page.destroy();
    const stop = undoWithKeys(page, () => {});
    expect(stop).not.toThrow();
  });

  it.each([
    ["Russian", { key: "я", code: "KeyZ" }, ["newer"]],
    ["German Z", { key: "z", code: "KeyY" }, ["newer"]],
    ["German Y", { key: "y", code: "KeyZ" }, []],
    ["Dvorak semicolon", { key: ";", code: "KeyZ" }, []],
  ])("finds Z on other keyboard layouts (%s)", (_layout, keys, expected) => {
    onPlatform("Linux x86_64");
    const { undone, press } = withTwoMoves();
    press({ ...keys, ctrlKey: true });
    expect(undone).toEqual(expected);
  });

  it.each([
    ["MacIntel", { metaKey: true }, ["newer"]],
    ["MacIntel", { ctrlKey: true }, []],
    ["Linux x86_64", { ctrlKey: true }, ["newer"]],
    ["Linux x86_64", { metaKey: true }, []],
  ])("uses only ⌘Z on a Mac and only Ctrl+Z elsewhere (%s, %o)", (platform, keys, expected) => {
    onPlatform(platform);
    const { undone, press } = withTwoMoves();
    press(keys);
    expect(undone).toEqual(expected);
  });
});
