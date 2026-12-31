import { afterEach, expect, it } from "vitest";
import { readingPlace } from "./reading-place";
import { keepPlace } from "./use-older-messages";

const VIEW = 200;

afterEach(() => document.body.replaceChildren());

/** Simulate layout using each row's data-height. */
function showRows(heights: Record<string, number>, scrolledTo: number) {
  const scroller = document.createElement("div");
  const column = document.createElement("div");
  scroller.append(column);
  document.body.append(scroller);
  const heightOf = (row: Element) => Number(row.getAttribute("data-height"));
  const total = (rows: Element[]) => rows.reduce((sum, row) => sum + heightOf(row), 0);
  scroller.scrollTop = scrolledTo;
  Object.defineProperty(scroller, "scrollHeight", { get: () => total([...column.children]) });
  scroller.getBoundingClientRect = () => new DOMRect(0, 0, 100, VIEW);
  Object.defineProperty(scroller, "clientHeight", { value: VIEW });
  const rowOf = (id: string, height: number) => {
    const row = document.createElement("p");
    row.id = id;
    row.dataset.height = String(height);
    row.getBoundingClientRect = () => {
      const rows = [...column.children];
      const above = total(rows.slice(0, rows.indexOf(row)));
      return new DOMRect(0, above - scroller.scrollTop, 100, heightOf(row));
    };
    return row;
  };
  column.append(...Object.entries(heights).map(([id, height]) => rowOf(id, height)));
  const grow = (id: string, by: number) => {
    const row = document.getElementById(id)!;
    row.dataset.height = String(heightOf(row) + by);
  };
  return { scroller, column, rowOf, grow };
}

it("holds the text at mid-screen when a picture above it grows", () => {
  const { scroller, grow } = showRows({ picture: 80, reading: 300, below: 500 }, 20);
  const place = readingPlace(scroller);
  place.hold();
  grow("picture", 499);
  expect(place.keep()).toBe(true);
  expect(scroller.scrollTop).toBe(519);
  // Calling keep again should not scroll twice.
  place.keep();
  expect(scroller.scrollTop).toBe(519);
});

it("holds the text midway above the floating footer and skips its empty space", () => {
  const { scroller, grow } = showRows({ picture: 60, reading: 30, below: 500 }, 0);
  const space = document.createElement("div");
  space.dataset.footerSpace = "";
  Object.defineProperty(space, "offsetHeight", { value: 60 });
  scroller.append(space);
  const place = readingPlace(scroller);
  place.hold();
  grow("picture", 40);
  grow("reading", 100);
  expect(place.keep()).toBe(true);
  expect(scroller.scrollTop).toBe(40);
});

it("preserves a manual scroll when the reply grows below", () => {
  const { scroller, grow } = showRows({ above: 80, reading: 300, reply: 500 }, 20);
  const place = readingPlace(scroller);
  place.hold();
  grow("reply", 100);
  scroller.scrollTop = 60;
  place.keep();
  expect(scroller.scrollTop).toBe(60);
});

it("keeps the top of the clicked row in place as it grows", () => {
  const { scroller, grow } = showRows({ row: 40, reading: 300, below: 500 }, 0);
  const place = readingPlace(scroller);
  place.hold(document.getElementById("row")!);
  grow("row", 250);
  place.keep();
  expect(scroller.scrollTop).toBe(0);
});

it("scrolls once when older rows load and Copy appears", () => {
  const { scroller, column, rowOf, grow } = showRows({ a: 100, b: 100, c: 400 }, 60);
  keepPlace(scroller, () => {
    column.prepend(rowOf("older", 250));
    // Loading the start of the oldest reply reveals its Copy button.
    grow("a", 40);
    grow("c", 500);
  });
  expect(scroller.scrollTop).toBe(350);
  readingPlace(scroller).keep();
  expect(scroller.scrollTop).toBe(350);
});

it("stays at the end when the placeholders above the chat disappear", () => {
  const { scroller, column } = showRows({ placeholders: 130, reply: 400 }, 330);
  keepPlace(scroller, () => {
    column.firstElementChild?.remove();
    // Simulate the browser moving to the new end when the chat gets shorter.
    scroller.scrollTop = 200;
  });
  expect(scroller.scrollTop).toBe(200);
});

it("keeps reply lines still as the reply grows above the midpoint", () => {
  const { scroller, grow } = showRows({ above: 100, reply: 60, sent: 40, status: 300 }, 120);
  for (const id of ["sent", "status"]) document.getElementById(id)!.dataset.belowReply = "";
  const place = readingPlace(scroller);
  place.hold();
  grow("reply", 50);
  place.keep();
  expect(scroller.scrollTop).toBe(120);
  // Scroll only to offset growth above the reply.
  grow("above", 30);
  place.keep();
  expect(scroller.scrollTop).toBe(150);
});

it("holds the text below a reply footer when Copy appears in the footer", () => {
  const { scroller, grow } = showRows({ reply: 80, footer: 60, next: 400 }, 0);
  document.getElementById("footer")!.dataset.replyFooter = "";
  const place = readingPlace(scroller);
  place.hold();
  grow("footer", 36);
  place.keep();
  expect(scroller.scrollTop).toBe(36);
});

it("keeps the distance from the end when the anchor disappears", () => {
  const { scroller, column, rowOf } = showRows({ a: 200, b: 100, c: 400 }, 20);
  keepPlace(scroller, () => column.firstElementChild?.replaceWith(rowOf("fold", 300)));
  expect(scroller.scrollTop).toBe(120);
});
