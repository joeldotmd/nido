import { afterEach, expect, it, vi } from "vitest";
import { keepPlace } from "./use-older-messages";

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

/** A scroller at the window's top whose children are as high as their `data-height`. */
function showRows(heights: Record<string, number>) {
  const scroller = document.createElement("div");
  let scrollTop = 0;
  Object.defineProperty(scroller, "scrollTop", {
    get: () => scrollTop,
    set: (top: number) => (scrollTop = top),
  });
  const heightOf = (row: Element) => Number(row.getAttribute("data-height"));
  Object.defineProperty(scroller, "scrollHeight", {
    get: () => [...scroller.children].reduce((sum, row) => sum + heightOf(row), 0),
  });
  const rowOf = (id: string, height: number) => {
    const row = document.createElement("p");
    row.dataset.rowId = id;
    row.dataset.height = String(height);
    row.getBoundingClientRect = () => {
      const rows = [...scroller.children];
      const above = rows.slice(0, rows.indexOf(row)).reduce((sum, each) => sum + heightOf(each), 0);
      return new DOMRect(0, above - scrollTop, 100, height);
    };
    return row;
  };
  scroller.append(...Object.entries(heights).map(([id, height]) => rowOf(id, height)));
  document.body.append(scroller);
  return { scroller, rowOf };
}

it("keeps the row at the top in place while rows come in above and a reply grows below", () => {
  const { scroller, rowOf } = showRows({ a: 100, b: 100, c: 400 });
  scroller.scrollTop = 120;
  keepPlace(scroller, () => {
    scroller.prepend(rowOf("older", 250));
    scroller.lastElementChild?.setAttribute("data-height", "900");
  });
  expect(scroller.scrollTop).toBe(370);
});

it("keeps the distance from the end when the row at the top is gone", () => {
  const { scroller, rowOf } = showRows({ a: 100, b: 100, c: 400 });
  scroller.scrollTop = 20;
  keepPlace(scroller, () => scroller.firstElementChild?.replaceWith(rowOf("fold", 300)));
  expect(scroller.scrollTop).toBe(220);
});
