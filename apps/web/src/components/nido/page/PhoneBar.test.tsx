import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { Editor, type JSONContent } from "@tiptap/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PickedBlocks } from "./block-handle";
import { pageExtensions } from "./page-schema";
import { PageTyping } from "./page-typing";
import { PhoneBar } from "./PhoneBar";
import { PhoneTableMenus } from "./PhoneTableMenus";

const keyboard = vi.hoisted(() => ({ open: false }));
vi.mock("@nido/ui", async (original) => ({
  ...(await original<object>()),
  useOnScreenKeyboard: () => keyboard.open,
}));

const WINDOW_HEIGHT = 844;
/** Supply the toolbar and menu positions because happy-dom doesn't calculate layout. */
const TOPS: Record<string, number> = { "phone-bar": 800, "phone-menu": 600 };

const paragraph = (text: string): JSONContent => ({
  type: "paragraph",
  content: [{ type: "text", text }],
});
const cell = (type: string, text: string): JSONContent => ({ type, content: [paragraph(text)] });

let editor: Editor;
function open(...content: JSONContent[]) {
  const element = document.createElement("div");
  document.body.append(element);
  editor = new Editor({
    element,
    extensions: [...pageExtensions(), PageTyping, PickedBlocks],
    content: { type: "doc", content },
  });
  editor.view.coordsAtPos = () => new DOMRect(0, 100, 0, 20);
  editor.view.focus();
  return editor;
}

function selectDivider() {
  let at = -1;
  editor.state.doc.descendants((node, position) => {
    if (node.type.name === "horizontalRule") at = position;
  });
  editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, at)));
}

const clearance = () => document.documentElement.style.getPropertyValue("--toast-clearance");

beforeEach(() => {
  vi.stubGlobal("innerHeight", WINDOW_HEIGHT);
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("coarse"),
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  const measure = Element.prototype.getBoundingClientRect;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const slot = this.getAttribute("data-slot") ?? "";
    if (slot === "toast-viewport") return new DOMRect(16, 828, 358, 0);
    const top = TOPS[slot];
    return top === undefined ? measure.call(this) : new DOMRect(0, top, 390, 844 - top);
  });
  const toasts = document.createElement("div");
  toasts.dataset.slot = "toast-viewport";
  document.body.append(toasts);
});
afterEach(() => {
  cleanup();
  editor.destroy();
  document.body.replaceChildren();
  keyboard.open = false;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("phone toolbar with a divider selected and the keyboard closed", () => {
  const divider = () => {
    open(paragraph("Above."), { type: "horizontalRule" }, paragraph("Below."));
    selectDivider();
    render(<PhoneBar editor={editor} hidden={false} />);
  };

  it("keeps toasts above the toolbar and any open menu", () => {
    divider();
    // The 44 px toolbar needs an 8 px gap. Toasts already leave 16 px, so add 36 px.
    expect(clearance()).toBe("36px");
    fireEvent.click(screen.getByRole("button", { name: "Block actions" }));
    expect(clearance()).toBe("236px");
    fireEvent.click(screen.getByRole("button", { name: "Block actions" }));
    expect(clearance()).toBe("36px");
    act(() => editor.commands.setTextSelection(2));
    expect(clearance()).toBe("");
  });

  it("closes the menu on Escape and keeps focus in the editor", () => {
    divider();
    fireEvent.click(screen.getByRole("button", { name: "Block actions" }));
    expect(screen.queryByRole("menu", { name: "Block actions" })).not.toBeNull();
    const kept = fireEvent.keyDown(editor.view.dom, { key: "Escape" });
    expect(kept).toBe(false);
    expect(screen.queryByRole("menu", { name: "Block actions" })).toBeNull();
    expect(document.activeElement).toBe(editor.view.dom);
    // Once the menu closes, the rest of the app can handle Escape again.
    expect(fireEvent.keyDown(editor.view.dom, { key: "Escape" })).toBe(true);
  });

  it("reserves space for the toolbar immediately and restores the page styles when it closes", () => {
    divider();
    const { style } = editor.view.dom;
    expect(style.paddingBottom).toBe("44px");
    expect(style.transitionProperty).toBe("none");
    act(() => editor.commands.setTextSelection(2));
    expect(style.paddingBottom).toBe("");
    expect(style.transitionProperty).toBe("");
  });
});

it("closes the Table menu on Escape", () => {
  keyboard.open = true;
  open({
    type: "table",
    content: [
      { type: "tableRow", content: [cell("tableHeader", "Item")] },
      { type: "tableRow", content: [cell("tableCell", "Tent")] },
    ],
  });
  editor.commands.setTextSelection(4);
  render(
    <>
      <PhoneBar editor={editor} hidden={false} />
      <PhoneTableMenus editor={editor} />
    </>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Table" }));
  expect(screen.queryByRole("menu", { name: "Table actions" })).not.toBeNull();
  fireEvent.keyDown(editor.view.dom, { key: "Escape" });
  expect(screen.queryByRole("menu", { name: "Table actions" })).toBeNull();
});

describe("phone toolbar after a tap whose cursor moves late", () => {
  /** Tap the page while the cursor is below the toolbar. The browser's cursor hasn't moved yet. */
  function tap() {
    open(paragraph("Above."), paragraph("Below."));
    const scroller = editor.view.dom.parentElement!;
    scroller.style.overflowY = "auto";
    const scrollBy = vi.fn();
    scroller.scrollBy = scrollBy;
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frames.push(frame));
    keyboard.open = true;
    render(<PhoneBar editor={editor} hidden={false} />);
    scrollBy.mockClear();
    editor.view.coordsAtPos = () => new DOMRect(0, 810, 0, 20);

    // Let the first frame after the tap run before the browser moves the cursor.
    getSelection()?.removeAllRanges();
    fireEvent.pointerDown(editor.view.dom);
    fireEvent.pointerUp(window);
    for (const frame of frames.splice(0)) frame(0);
    expect(scrollBy).not.toHaveBeenCalled();
    return scrollBy;
  }
  const select = (position: number) =>
    act(() => {
      const { state, view } = editor;
      view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, position)));
    });

  beforeEach(() => void vi.useFakeTimers({ toFake: ["performance"] }));
  afterEach(() => void vi.useRealTimers());

  it("scrolls the cursor into view when the selection changes a frame after a tap", () => {
    const scrollBy = tap();
    // Simulate a selection change after the editor's 50ms pointer window has expired.
    vi.advanceTimersByTime(900);
    select(11);
    expect(scrollBy).toHaveBeenCalledTimes(1);

    // A later selection change from the app shouldn't scroll the page again.
    select(9);
    expect(scrollBy).toHaveBeenCalledTimes(1);
  });

  it("doesn't scroll for a selection change more than a second after a tap", () => {
    const scrollBy = tap();
    vi.advanceTimersByTime(1100);
    select(11);
    expect(scrollBy).not.toHaveBeenCalled();
  });
});
