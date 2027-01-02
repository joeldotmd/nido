import { cleanup, renderHook } from "@testing-library/react";
import { Editor } from "@tiptap/react";
import { afterEach, expect, it } from "vitest";
import { pageExtensions } from "./page-schema";
import { addRoomAtEnd, useTypedInSight } from "./typed-menu-place";

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

it("adds padding to a short page immediately and restores the original padding and transition on unmount", () => {
  const box = (top: number, height: number) => {
    const element = document.createElement("div");
    element.getBoundingClientRect = () => new DOMRect(0, top, 390, height);
    return element;
  };
  const scroller = box(0, 800);
  scroller.style.overflowY = "auto";
  scroller.scrollBy = () => {};
  document.body.append(scroller);
  const editor = new Editor({ element: scroller, extensions: pageExtensions() });
  const page = editor.view.dom;
  page.getBoundingClientRect = () => new DOMRect(0, 0, 390, 800);
  page.style.paddingBottom = "44px";
  page.style.transitionProperty = "color";
  const panel = { current: box(500, 300) };
  const typed = () => new DOMRect(0, 700, 0, 20);

  const { unmount } = renderHook(() => useTypedInSight(editor, true, panel, typed, null));
  // The line ends at 720 px. To clear the menu at 500 px by 8 px, the page needs 228 px of extra
  // scroll space.
  expect(page.style.paddingBottom).toBe("272px");
  expect(page.style.transitionProperty).toBe("none");
  unmount();
  expect(page.style.paddingBottom).toBe("44px");
  expect(page.style.transitionProperty).toBe("color");
  editor.destroy();
});

it.each(["first", "last"])(
  "removes each control's padding separately when the toolbar closes %s",
  (order) => {
    const page = document.createElement("div");
    page.style.paddingBottom = "10px";
    page.style.transitionProperty = "color";
    document.body.append(page);
    const removeToolbar = addRoomAtEnd(page, 44);
    const removeMenu = addRoomAtEnd(page, 200);
    expect(page.style.paddingBottom).toBe("254px");
    const [one, other] =
      order === "first" ? [removeToolbar, removeMenu] : [removeMenu, removeToolbar];
    one();
    expect(page.style.paddingBottom).toBe(order === "first" ? "210px" : "54px");
    expect(page.style.transitionProperty).toBe("none");
    other();
    expect(page.style.paddingBottom).toBe("10px");
    expect(page.style.transitionProperty).toBe("color");
  },
);
