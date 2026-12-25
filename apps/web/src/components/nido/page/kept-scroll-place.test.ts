import { Editor } from "@tiptap/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KeptScrollPlace } from "./kept-scroll-place";
import { pageExtensions } from "./page-schema";
import { FROM_CORE } from "./page-typing";

let editor: Editor | undefined;
let scroller: HTMLElement | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
  scroller?.remove();
  scroller = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/**
 * Six paragraphs in a 300px scrolling box, scrolled 250px down. A block is 100px high as first
 * drawn and 40px when drawn anew, like a block away from the screen that forgot its height.
 */
function editing() {
  const box = document.createElement("div");
  box.style.overflowY = "auto";
  document.body.append(box);
  scroller = box;
  let scrolled = 250;
  Object.defineProperty(box, "scrollTop", {
    get: () => scrolled,
    set: (value: number) => {
      scrolled = value;
    },
  });
  Object.defineProperty(box, "scrollHeight", { get: () => 2000 });
  Object.defineProperty(box, "clientHeight", { get: () => 300 });
  editor = new Editor({
    element: box,
    extensions: [...pageExtensions(), KeptScrollPlace],
    content: [0, 1, 2, 3, 4, 5].map((n) => `<p>Part ${n}</p>`).join(""),
  });
  const { view } = editor;
  const first = new Set(view.dom.children);
  let redrawn = 40;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this === box) return new DOMRect(0, 0, 600, 300);
    const blocks = [...view.dom.children];
    const height = (block: Element) => (first.has(block) ? 100 : redrawn);
    const above = blocks
      .slice(0, blocks.indexOf(this))
      .reduce((sum, block) => sum + height(block), 0);
    return new DOMRect(0, above - scrolled, 600, height(this));
  });
  const top = (text: string) =>
    [...view.dom.children].find((block) => block.textContent === text)?.getBoundingClientRect().top;
  /**
   * Gives each paragraph a new key, as a save's answer does, so each is drawn anew. `replacing`
   * also replaces one block, as Core does with one it reads differently.
   */
  const answer = (fromCore: boolean, replacing?: { index: number; text: string }) => {
    const { doc, schema, tr } = view.state;
    doc.forEach((_node, position, index) => {
      tr.setNodeAttribute(position, "key", `g2:${index}`);
    });
    if (replacing !== undefined) {
      let position = 0;
      for (let index = 0; index < replacing.index; index++) position += doc.child(index).nodeSize;
      const replaced = doc.child(replacing.index);
      tr.replaceWith(
        position,
        position + replaced.nodeSize,
        schema.node("paragraph", null, schema.text(replacing.text)),
      );
    }
    view.dispatch(fromCore ? tr.setMeta(FROM_CORE, true) : tr);
  };
  /** The browser lays the blocks drawn anew out at `height`, and scrolls the Page to `to`. */
  const layOut = (height: number, to: number) => {
    redrawn = height;
    scrolled = to;
  };
  return { view, top, answer, layOut, scrolled: () => scrolled };
}

describe("the place on the screen kept through a save's answer", () => {
  it("scrolls the first block whose top shows back to where it was once the answer draws it anew", () => {
    const page = editing();
    expect(page.top("Part 3")).toBe(50);
    page.answer(true);
    // Not "Part 2", mostly above the screen: drawn anew it may stay a line high, and all below move.
    expect(page.top("Part 3")).toBe(50);
    expect(page.scrolled()).toBe(70);
  });

  it("scrolls back again once the browser has laid the blocks out, for two frames at most", () => {
    const laidOut: (() => void)[] = [];
    const stopped = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          laidOut.push(callback);
        }
        observe() {}
        disconnect() {
          stopped();
        }
      },
    );
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
      frames.push(callback),
    );
    vi.stubGlobal("cancelAnimationFrame", () => {});
    const page = editing();
    page.answer(true);
    // Laid out near the screen, the blocks grow, and the browser's own scroll anchoring moves it.
    page.layOut(60, 200);
    expect(page.top("Part 3")).toBe(-20);
    laidOut.forEach((scrollBack) => scrollBack());
    expect(page.top("Part 3")).toBe(50);
    expect(stopped).not.toHaveBeenCalled();
    frames.shift()?.(0);
    frames.shift()?.(0);
    expect(stopped).toHaveBeenCalled();
  });

  it("keeps that block in place when a step from Core adds one above it", () => {
    const page = editing();
    const { schema } = page.view.state;
    const tr = page.view.state.tr.insert(0, schema.node("paragraph", null, schema.text("New")));
    page.view.dispatch(tr.setMeta(FROM_CORE, true));
    expect(page.top("Part 3")).toBe(50);
  });

  it("keeps the block Core puts in that block's place where that block was", () => {
    const page = editing();
    page.answer(true, { index: 3, text: "Part 3, read anew" });
    expect(page.top("Part 3, read anew")).toBe(50);
  });

  it("leaves the scrolling alone for the Page's own steps, such as typing", () => {
    const page = editing();
    page.answer(false);
    expect(page.scrolled()).toBe(250);
  });
});
