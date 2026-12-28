// `measure:long-chat` tracks frame times in the page while scrolling or streaming a reply.
// A jump means a visible row moved more or less than the scroll did.
import type { Page } from "@playwright/test";

export type Frames = {
  /** Messages and reply text blocks on the page at the end. */
  rows: number;
  /** Time between frames in ms. */
  frames: number[];
  /** Signed jump distances in pixels, excluding jumps of 2px or less. */
  jumps: number[];
  /** Frames we couldn't check for jumps. The tracked element was missing or removed. */
  unchecked: number;
  /** Time spent at the top waiting for older messages, in ms. */
  waited: number;
};

/** Pixels per frame. At 60fps, about nine desktop screens per second. */
const STEP = 120;

/**
 * Scroll up a fixed distance per frame until `rows` load or the first message appears.
 * Rows should move with the scroll. Return one entry per group of `every` rows, including
 * the last partial group.
 */
export function scrollUp(page: Page, rows: number, every: number): Promise<Frames[]> {
  return page.evaluate(
    ({ rows, every, step }) =>
      new Promise<Frames[]>((resolve, reject) => {
        const newest = [...document.querySelectorAll("p[data-row-id]")].at(-1);
        const scroller = newest?.closest(".overflow-y-auto");
        if (!(scroller instanceof HTMLElement)) throw new Error("No chat is open.");
        const count = () => scroller.querySelectorAll("[data-row-id]").length;
        const topOf = (element: Element) => element.getBoundingClientRect().top;
        // A row can grow above the text and move it without moving the row's top.
        const middleText = () => {
          const { left, top, width, height } = scroller.getBoundingClientRect();
          const found = document.elementFromPoint(left + width / 2, top + height / 2);
          return found?.closest("[data-row-id]") ? found : undefined;
        };
        const parts: Frames[] = [];
        let part: Frames = { rows: 0, frames: [], jumps: [], unchecked: 0, waited: 0 };
        /** Time in ms since the scroller reached the top. */
        let stuck = 0;
        let text: Element | undefined;
        let expected = 0;
        let last = performance.now();
        // Scroll between frames so the page can handle the scroll before the next measurement.
        const nextFrame = () => requestAnimationFrame(() => setTimeout(frame));
        const frame = () => {
          const now = performance.now();
          const took = now - last;
          last = now;
          part.frames.push(took);
          if (text?.isConnected) {
            const jump = topOf(text) - expected;
            if (Math.abs(jump) > 2) part.jumps.push(Math.round(jump));
          } else if (parts.length > 0 || part.frames.length > 1) {
            // Skip only the first frame of the entire scroll.
            part.unchecked++;
          }
          const loaded = count();
          const first = scroller.scrollTop === 0;
          if (first) part.waited += took;
          stuck = first ? stuck + took : 0;
          if (stuck > 60_000) return reject(new Error("Older messages didn't arrive."));
          const done =
            loaded >= rows || (first && scroller.querySelector('[data-slot="skeleton"]') === null);
          if (loaded >= (parts.length + 1) * every || done) {
            parts.push({ ...part, rows: loaded });
            part = { rows: 0, frames: [], jumps: [], unchecked: 0, waited: 0 };
          }
          if (done) return resolve(parts);
          text = middleText();
          const before = scroller.scrollTop;
          scroller.scrollTop = before - step;
          if (text) expected = topOf(text);
          nextFrame();
        };
        // Signal a manual scroll.
        scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: -step, bubbles: true }));
        nextFrame();
      }),
    { rows, every, step: STEP },
  );
}

/** Record frame times from the first reply text (`starts`) until `ends` appears. */
export function recordFrames(page: Page, starts: string, ends: string): Promise<Frames> {
  return page.evaluate(
    ({ starts, ends }) =>
      new Promise<Frames>((resolve, reject) => {
        const frames: number[] = [];
        const column = [...document.querySelectorAll("p[data-row-id]")].at(-1)?.parentElement;
        // Search from the end to avoid scanning the whole chat every frame.
        const newestText = () => {
          let row = column?.lastElementChild;
          while (row && !row.matches("div[data-row-id]")) row = row.previousElementSibling;
          return row;
        };
        // Skip the identical earlier reply.
        const before = newestText();
        const opened = performance.now();
        let last = opened;
        let started = false;
        const frame = (now: number) => {
          if (now - opened > 60_000) return reject(new Error("The reply didn't finish."));
          const newest = newestText();
          const text = newest === before ? "" : (newest?.textContent ?? "");
          if (started) frames.push(now - last);
          last = now;
          started ||= text.startsWith(starts);
          if (started && text.includes(ends)) {
            const rows = document.querySelectorAll("[data-row-id]").length;
            return resolve({ rows, frames, jumps: [], unchecked: 0, waited: 0 });
          }
          requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      }),
    { starts, ends },
  );
}
