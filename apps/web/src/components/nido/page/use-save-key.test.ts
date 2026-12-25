import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SaveQueue, type SaveTarget } from "../save-queue";
import type { PageStart } from "./page-save";
import { retryingHeld } from "./page-save-alerts";
import { pageSaveQueues } from "./use-page-saving";
import { useSaveKey } from "./use-save-key";

const save = { code: "KeyS", key: "s", ctrlKey: true, bubbles: true, cancelable: true };
const pressOn = (target: EventTarget, init: KeyboardEventInit) => {
  const event = new KeyboardEvent("keydown", init);
  target.dispatchEvent(event);
  return event;
};
const page = (path: string): SaveTarget => ({ nestId: "nest", id: null, path });

/** A save for each Page, which only counts them. */
function queues() {
  const saves = new Map<string, number>();
  const save = (target: SaveTarget) => {
    saves.set(target.path, (saves.get(target.path) ?? 0) + 1);
  };
  return { saves, save };
}

/** A start holding only a revision, all a queue reads of it. */
function fromRevision(revision: string): PageStart {
  const value: unknown = { revision };
  if (!isStart(value)) throw new Error("not a start");
  return value;
}
const isStart = (value: unknown): value is PageStart =>
  typeof value === "object" && value !== null && "revision" in value;
const isDoc = (value: unknown): value is ProseMirrorNode => typeof value === "object";

describe("useSaveKey", () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.useRealTimers();
  });

  it("saves the Page's queue at once, blocks Core refused included", () => {
    vi.useFakeTimers();
    const target = page("held.md");
    const send = vi.fn(() => new Promise<PageStart>(() => {}));
    const queue = pageSaveQueues.open(target, () => new SaveQueue(fromRevision("r1"), send));
    const doc: unknown = {};
    if (!isDoc(doc)) throw new Error("not a doc");
    queue.change(doc);
    renderHook(() => useSaveKey(target));
    pressOn(window, save);
    expect(send).toHaveBeenCalledTimes(1);
    expect(retryingHeld.has(queue)).toBe(true);
  });

  it("Ctrl+S saves every Page shown, once, and cancels the browser's Save Page", () => {
    const pages = queues();
    renderHook(() => useSaveKey(page("one.md"), pages.save));
    const other = renderHook(() => useSaveKey(page("two.md"), pages.save));
    expect(pressOn(window, save).defaultPrevented).toBe(true);
    expect(Object.fromEntries(pages.saves)).toEqual({ "one.md": 1, "two.md": 1 });
    other.unmount();
    pressOn(window, save);
    expect(Object.fromEntries(pages.saves)).toEqual({ "one.md": 2, "two.md": 1 });
  });

  it("by physical key, with no other modifier", () => {
    const pages = queues();
    renderHook(() => useSaveKey(page("one.md"), pages.save));
    // Dvorak types "o" on the key a US keyboard labels S, and "s" on the one it labels ";".
    expect(pressOn(window, { ...save, key: "o" }).defaultPrevented).toBe(true);
    expect(pressOn(window, { ...save, code: "Semicolon" }).defaultPrevented).toBe(false);
    // With Shift it's strikethrough, in the Page.
    expect(pressOn(window, { ...save, shiftKey: true }).defaultPrevented).toBe(false);
    expect(pressOn(window, { ...save, altKey: true }).defaultPrevented).toBe(false);
    expect(pages.saves.get("one.md")).toBe(1);
  });

  it("saves once while the key is held, and not while a dialog is open", () => {
    const saveNow = vi.fn();
    renderHook(() => useSaveKey(page("one.md"), saveNow));
    pressOn(window, save);
    expect(pressOn(window, { ...save, repeat: true }).defaultPrevented).toBe(true);
    expect(saveNow).toHaveBeenCalledTimes(1);
    const dialog = document.body.appendChild(document.createElement("div"));
    dialog.setAttribute("role", "dialog");
    const field = dialog.appendChild(document.createElement("input"));
    pressOn(field, save);
    expect(saveNow).toHaveBeenCalledTimes(1);
  });
});
