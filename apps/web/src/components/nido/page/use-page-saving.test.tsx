import type {
  PageBlock,
  PageDocument,
  PageInline,
  PageSaveAnswer,
} from "@nido/core/content-contract";
import { renderHook, waitFor } from "@testing-library/react";
import { Editor } from "@tiptap/react";
import { isRecord, toast } from "@nido/ui";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { server } from "@/test/msw-server";
import { pageDocumentToTiptap, type PageLinks } from "./page-document-to-tiptap";
import { pageExtensions } from "./page-schema";
import { PageTyping } from "./page-typing";
import { notSavedCount } from "./not-saved-marks";
import { pairsOf } from "./kept-pairs";
import { keyOf } from "./tiptap-to-page-blocks";
import { SAVE_AFTER_PAUSE_MS } from "../save-queue";
import { pageSaveQueues, TYPING_PAUSE_MS, usePageSaving, type PageSaving } from "./use-page-saving";

const links: PageLinks = {
  item: ({ path }) => ({ href: `/at/${path}`, route: `/at/${path}` }),
  raw: (path) => `/raw/${path}`,
};

const noRange = { start: 0, end: 0 };
const text = (value: string): PageInline => ({ type: "text", value, range: noRange });
const p = (key: string, words: string): PageBlock => ({
  key,
  id: null,
  range: noRange,
  byteRange: noRange,
  contentRange: noRange,
  data: { type: "paragraph", inline: [text(words)] },
  children: [],
});

const document_: PageDocument = {
  schema: "nido.page-document.v1",
  pageId: "composed-page",
  revision: "r0",
  text: "Words.\n",
  bom: false,
  writable: true,
  frontmatter: null,
  metadata: { role: null, issues: [] },
  blocks: [p("b0", "Words.")],
};

const saved = (
  revision: string,
  fromOutside = false,
  path = "notes.md",
): Extract<PageSaveAnswer, { status: "saved" }> => ({
  status: "saved",
  nestId: "n",
  path,
  revision,
  change: { from: 0, to: 0, text: "" },
  retake: [],
  report: {
    fromOutside,
    keptBoth: [],
    kept: [],
    keptAgainstDelete: [],
    tableRows: [],
    strayCellsDropped: 0,
  },
});

let editor: Editor | undefined;
beforeEach(() => {
  // Time runs, so the editor and the answers go on as in a browser, and a test skips a pause.
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  editor?.destroy();
  editor = undefined;
  vi.useRealTimers();
});

/** The editor's top-level blocks' keys, null for a block no save has counted yet. */
const keys = (shown: Editor) => {
  const found: (string | null)[] = [];
  shown.state.doc.forEach((block) => found.push(keyOf(block)));
  return found;
};

let pages = 0;

/**
 * A Page open for typing, saved through its queue. Each save is recorded and waits until the test
 * answers it with the next revision or, with `refuse`, as Core refusing its first edit.
 */
async function openForTyping({
  fromOutside = false,
  refuse = false,
  answerWith,
}: {
  fromOutside?: boolean;
  refuse?: boolean;
  /** Each save's answer, by its count from 1, instead of `saved`. */
  answerWith?: (count: number, path: string) => PageSaveAnswer;
} = {}) {
  pages++;
  const path = `notes-${pages}.md`;
  const sent: unknown[] = [];
  const waiting: (() => void)[] = [];
  server.use(
    http.post("/v1/nests/:nestId/items/document/edits", async ({ request }) => {
      const body: unknown = await request.json();
      const sentPath = isRecord(body) && typeof body.path === "string" ? body.path : undefined;
      // A Page an earlier test left saves what's unsaved as its view goes: answered at once.
      if (sentPath !== path) return HttpResponse.json(saved("elsewhere", false, sentPath));
      sent.push(body);
      await new Promise<void>((resolve) => waiting.push(resolve));
      if (refuse) {
        const refused = [{ edit: 0, reason: "malformed" as const, message: "No." }];
        return HttpResponse.json({ status: "refused", refused } satisfies PageSaveAnswer);
      }
      if (answerWith) return HttpResponse.json(answerWith(sent.length, path));
      return HttpResponse.json(saved(`r${sent.length}`, fromOutside, path));
    }),
  );
  const content = pageDocumentToTiptap(document_, links);
  const shown = new Editor({
    element: document.createElement("div"),
    extensions: [...pageExtensions(), PageTyping],
    content,
    enableInputRules: false,
    enablePasteRules: false,
  });
  editor = shown;
  const target = { nestId: "n", path, id: `page-${pages}` };
  const readAgain = vi.fn();
  const saving: PageSaving = {
    document: document_,
    target,
    name: path,
    readAgain,
    readAt: 0,
    links,
  };
  const hook = renderHook(
    ({ shownSaving }: { shownSaving: PageSaving }) =>
      usePageSaving(shown, pageDocumentToTiptap(shownSaving.document, links), shownSaving),
    { initialProps: { shownSaving: saving } },
  );
  await waitFor(() => expect(hook.result.current).toBe(true));
  const queue = pageSaveQueues.get(target);
  if (!queue) throw new Error("No save queue");
  /** Answers the save on its way, and waits until the queue has its answer. */
  const answer = async () => {
    await waitFor(() => expect(waiting).toHaveLength(1));
    waiting.shift()?.();
    await waitFor(() => expect(queue.getState().status).not.toBe("saving"));
  };
  /** Sends what's unsaved now, and answers it. */
  const save = async () => {
    queue.saveNow();
    await answer();
  };
  return { shown, queue, sent, save, saving, hook, readAgain };
}

/** Adds a paragraph saying `words` at the end of the Page, and puts the cursor after it. */
function addParagraph(shown: Editor, words: string) {
  shown.commands.insertContentAt(shown.state.doc.content.size, {
    type: "paragraph",
    content: [{ type: "text", text: words }],
  });
  shown.commands.setTextSelection(shown.state.doc.content.size - 1);
}

/** What an input method does as it composes `text` at the cursor, as the editor reads it. */
function compose(shown: Editor, text: string) {
  shown.view.dispatch(shown.state.tr.insertText(text).setMeta("composition", 1));
}

describe("a save's answer", () => {
  it("counts the keys again only once a composition ends and typing pauses, and what's typed meanwhile still saves", async () => {
    const { shown, sent, save } = await openForTyping();
    addParagraph(shown, "More");
    // An input method starts composing in the new paragraph as the save's answer comes. The blocks
    // keep their keys, so none is drawn again under the composition.
    shown.view.dom.dispatchEvent(new CompositionEvent("compositionstart"));
    expect(shown.view.composing).toBe(true);
    await save();
    expect(keys(shown)).toEqual(["b0", null]);

    // The composed character is queued from the keys the editor has. The keys are counted again
    // once the composition ends and typing pauses.
    compose(shown, "か");
    shown.view.dom.dispatchEvent(new CompositionEvent("compositionend", { data: "か" }));
    expect(keys(shown)).toEqual(["b0", null]);
    await vi.advanceTimersByTimeAsync(TYPING_PAUSE_MS);
    expect(keys(shown)[0]).toBe("1~b0");

    // The next save puts the paragraph's words in place of the one the first save wrote.
    await save();
    expect(sent[1]).toMatchObject({
      revision: "r1",
      edits: [
        {
          parent: null,
          from: 1,
          to: 2,
          blocks: [{ kind: "new", data: { type: "paragraph", inline: [{ value: "Moreか" }] } }],
        },
      ],
    });
  });

  it("that refuses a block marks it only once a composition ends, so no mark redraws a block under it", async () => {
    const { shown, save } = await openForTyping({ refuse: true });
    addParagraph(shown, "More");
    // An input method starts composing in the first paragraph as Core refuses the new one.
    shown.commands.setTextSelection(1);
    shown.view.dom.dispatchEvent(new CompositionEvent("compositionstart"));
    await save();
    expect(notSavedCount(shown.state)).toBe(0);

    // The composition ends with nothing typed, so no other save goes.
    shown.view.dom.dispatchEvent(new CompositionEvent("compositionend", { data: "" }));
    await vi.advanceTimersByTimeAsync(TYPING_PAUSE_MS);
    expect(notSavedCount(shown.state)).toBe(1);
  });

  it("waits until typing pauses, also with no input method", async () => {
    const { shown, save } = await openForTyping();
    addParagraph(shown, "More");
    await save();
    expect(keys(shown)).toEqual(["b0", null]);

    // A letter typed before the pause is over starts it again.
    await vi.advanceTimersByTimeAsync(TYPING_PAUSE_MS / 2);
    shown.commands.insertContent("!");
    await vi.advanceTimersByTimeAsync(TYPING_PAUSE_MS / 2 + 50);
    expect(keys(shown)).toEqual(["b0", null]);
    await vi.advanceTimersByTimeAsync(TYPING_PAUSE_MS);
    expect(keys(shown)[0]).toBe("1~b0");
  });

  it("whose keys wait is still the Page's own: a late read at its revision changes nothing shown", async () => {
    const { shown, queue, save, saving, hook, readAgain } = await openForTyping();
    addParagraph(shown, "More");
    shown.view.dom.dispatchEvent(new CompositionEvent("compositionstart"));
    // Two saves answered while one character is composed: "More" as r1, then "か" as r2.
    await save();
    compose(shown, "か");
    await save();
    expect(queue.start.revision).toBe("r2");
    expect(keys(shown)).toEqual(["b0", null]);

    // The read at r1 comes late. It's the Page's own save, not a change from outside: the editor
    // keeps what it shows, and the Page is read once more.
    const late = { ...saving, document: { ...document_, revision: "r1" }, readAt: 1 };
    hook.rerender({ shownSaving: late });
    expect(shown.state.doc.textContent).toBe("Words.Moreか");
    expect(readAgain).toHaveBeenCalledTimes(1);
    expect(queue.start.revision).toBe("r2");
  });

  it("that merged a change from outside takes the Page as Core reads it only once the composition ends", async () => {
    const { shown, save, saving, hook, readAgain } = await openForTyping({ fromOutside: true });
    addParagraph(shown, "More");
    shown.view.dom.dispatchEvent(new CompositionEvent("compositionstart"));
    compose(shown, "か");
    // The save of "Moreか" is answered while "か" is still being composed. Core merged a change from
    // outside into it, and nothing else waits to save.
    await save();
    expect(keys(shown)).toEqual(["b0", null]);

    // The folder watcher's read at that revision comes during the composition. The editor keeps
    // what it shows, so nothing is drawn again under it.
    const outside = {
      ...document_,
      revision: "r1",
      blocks: [...document_.blocks, p("b1", "Moreか"), p("b2", "From outside.")],
    };
    hook.rerender({ shownSaving: { ...saving, document: outside, readAt: 1 } });
    expect(shown.state.doc.textContent).toBe("Words.Moreか");
    expect(keys(shown)).toEqual(["b0", null]);

    // Once the composition ends and typing pauses, the keys are counted again and the Page is read
    // again to take the change from outside.
    shown.view.dom.dispatchEvent(new CompositionEvent("compositionend", { data: "か" }));
    await vi.advanceTimersByTimeAsync(TYPING_PAUSE_MS);
    expect(keys(shown)[0]).toBe("1~b0");
    expect(readAgain).toHaveBeenCalled();
  });
});

// Match the saved file by its revision even when the next edit starts from the editor’s version.
describe("reading a merged Page after a save", () => {
  it("marks both versions when the file revision matches the last save", async () => {
    const { shown, queue, save, saving, hook, readAgain } = await openForTyping({
      answerWith: (count, path) => ({
        ...saved(`r${count}`, true, path),
        report: { ...saved("", true).report, keptBoth: [{ theirs: ["b1"], mine: ["b2"] }] },
        own: { revision: `own${count}`, change: { from: 7, to: 7, text: "\nMore\n" }, retake: [] },
      }),
    });
    addParagraph(shown, "More");
    await save();
    await vi.advanceTimersByTimeAsync(TYPING_PAUSE_MS);
    expect(queue.start.revision).toBe("own1");
    expect(queue.start.text).toBe("Words.\n\nMore\n");
    expect(readAgain).toHaveBeenCalled();

    const merged = {
      ...document_,
      revision: "r1",
      blocks: [...document_.blocks, p("b1", "From outside."), p("b2", "More")],
    };
    hook.rerender({ shownSaving: { ...saving, document: merged, readAt: 1 } });
    expect(shown.state.doc.textContent).toBe("Words.From outside.More");
    expect(pairsOf(shown.state)).toHaveLength(1);
    expect(queue.start.revision).toBe("r1");
  });
});

describe("pairs the editor can't mark", () => {
  it("keeps both descriptions while typing and closes both messages on leaving", async () => {
    const add = vi.spyOn(toast, "add");
    const update = vi.spyOn(toast, "update");
    const close = vi.spyOn(toast, "close");
    try {
      const { shown, save, saving, hook } = await openForTyping({
        answerWith: (count, path) => ({
          ...saved(`r${count}`, true, path),
          report: { ...saved("", true).report, keptBothUnmarked: count },
          own: { revision: `own${count}`, change: { from: 0, to: 0, text: "" }, retake: [] },
        }),
      });
      for (const { word, revision } of [
        { word: "More", revision: "r1" },
        { word: "Again", revision: "r2" },
      ]) {
        addParagraph(shown, word);
        await save();
        await vi.advanceTimersByTimeAsync(TYPING_PAUSE_MS);
        hook.rerender({
          shownSaving: {
            ...saving,
            document: { ...document_, revision, blocks: [...document_.blocks] },
            readAt: revision === "r1" ? 1 : 2,
          },
        });
        await waitFor(() =>
          expect(add).toHaveBeenCalledWith(
            expect.objectContaining({
              id: `kept-not-shown-${revision}`,
              title: revision === "r1" ? "Both versions saved" : "Both versions saved for 2 edits",
              description:
                revision === "r1"
                  ? "Both edits are on the page. You can delete either one."
                  : "The page includes both versions of each edit. You can delete the ones you don’t want.",
            }),
          ),
        );
      }
      expect(update).not.toHaveBeenCalled();
      expect(close).not.toHaveBeenCalledWith("kept-not-shown-r1");
      hook.unmount();
      expect(close).toHaveBeenCalledWith("kept-not-shown-r1");
      expect(close).toHaveBeenCalledWith("kept-not-shown-r2");
    } finally {
      add.mockRestore();
      update.mockRestore();
      close.mockRestore();
    }
  });

  it.each([0, 1])(
    "shows only the title when an earlier edit is uncertain and %i new edits lack labels",
    async (current) => {
      const add = vi.spyOn(toast, "add");
      try {
        const { shown, sent, save, saving, hook } = await openForTyping({
          answerWith: (count, path) => ({
            ...saved(`r${count}`, true, path),
            report: {
              ...saved("", true).report,
              keptBoth: count === 1 ? [{ theirs: ["b1"], mine: ["b2"] }] : [],
              keptBeforeUnplaced: count === 1 ? undefined : 1,
              keptBothUnmarked: count === 1 ? 0 : current,
            },
            own:
              count === 1
                ? { revision: "own1", change: { from: 7, to: 7, text: "\nMore\n" }, retake: [] }
                : { revision: "own2", change: { from: 13, to: 13, text: "\nAgain\n" }, retake: [] },
          }),
        });
        addParagraph(shown, "More");
        await save();
        addParagraph(shown, "Again");
        await save();
        await vi.advanceTimersByTimeAsync(TYPING_PAUSE_MS);
        expect(sent[1]).toMatchObject({
          keptBefore: { revision: "r1", keptBoth: [{ theirs: ["b1"], mine: ["b2"] }] },
        });
        expect(add).not.toHaveBeenCalledWith(expect.objectContaining({ id: "kept-not-shown-r2" }));

        const merged = {
          ...document_,
          revision: "r2",
          blocks: [...document_.blocks, p("b1", "Elsewhere."), p("b2", "More"), p("b3", "Again")],
        };
        hook.rerender({ shownSaving: { ...saving, document: merged, readAt: 1 } });
        await waitFor(() =>
          expect(add).toHaveBeenCalledWith(
            expect.objectContaining({
              title: current ? "Both versions saved for 2 edits" : "Both versions saved",
              description: undefined,
            }),
          ),
        );
        expect(pairsOf(shown.state)).toHaveLength(0);

        // Leaving the Page should dismiss its message.
        const close = vi.spyOn(toast, "close");
        try {
          hook.unmount();
          expect(close).toHaveBeenCalledWith("kept-not-shown-r2");
        } finally {
          close.mockRestore();
        }
      } finally {
        add.mockRestore();
      }
    },
  );

  it("counts the pair without marking it when the file changes again after the save", async () => {
    const add = vi.spyOn(toast, "add");
    try {
      const { shown, save, saving, hook } = await openForTyping({
        answerWith: (count, path) => ({
          ...saved(`r${count}`, true, path),
          report: { ...saved("", true).report, keptBoth: [{ theirs: ["b1"], mine: ["b2"] }] },
          own: {
            revision: `own${count}`,
            change: { from: 7, to: 7, text: "\nMore\n" },
            retake: [],
          },
        }),
      });
      addParagraph(shown, "More");
      await save();
      await vi.advanceTimersByTimeAsync(TYPING_PAUSE_MS);

      const later = {
        ...document_,
        revision: "r5",
        blocks: [...document_.blocks, p("b1", "From outside."), p("b2", "More"), p("b3", "Later.")],
      };
      hook.rerender({ shownSaving: { ...saving, document: later, readAt: 1 } });
      await waitFor(() =>
        expect(add).toHaveBeenCalledWith(
          expect.objectContaining({ title: "Both versions saved", description: undefined }),
        ),
      );
      expect(pairsOf(shown.state)).toHaveLength(0);
    } finally {
      add.mockRestore();
    }
  });
});

// A file watcher can report the merged revision while the editor is still handling input.
describe("receiving a merged Page during text input", () => {
  it.each(["a composition", "the typing pause"])(
    "waits until after %s to display the merged file",
    async (during) => {
      const composing = during === "a composition";
      const { shown, save, saving, hook, readAgain } = await openForTyping({
        answerWith: (count, path) => ({
          ...saved(`r${count}`, true, path),
          own: {
            revision: `own${count}`,
            change: { from: 7, to: 7, text: "\nMore\n" },
            retake: [],
          },
        }),
      });
      addParagraph(shown, "More");
      if (composing) {
        shown.view.dom.dispatchEvent(new CompositionEvent("compositionstart"));
        compose(shown, "か");
      }
      // Save immediately so the response arrives before the typing pause ends.
      await save();
      const words = composing ? "Moreか" : "More";
      const merged = {
        ...document_,
        revision: "r1",
        blocks: [...document_.blocks, p("b1", words), p("b2", "From outside.")],
      };
      // Simulate two reads of the saved file before the editor finishes handling input.
      hook.rerender({ shownSaving: { ...saving, document: merged, readAt: 1 } });
      hook.rerender({ shownSaving: { ...saving, document: merged, readAt: 2 } });
      expect(shown.state.doc.textContent).toBe(`Words.${words}`);

      readAgain.mockClear();
      if (composing) {
        shown.view.dom.dispatchEvent(new CompositionEvent("compositionend", { data: "か" }));
      }
      await vi.advanceTimersByTimeAsync(TYPING_PAUSE_MS);
      expect(readAgain).toHaveBeenCalled();
      hook.rerender({ shownSaving: { ...saving, document: merged, readAt: 3 } });
      expect(shown.state.doc.textContent).toBe(`Words.${words}From outside.`);
    },
  );
});

describe("the Page a save goes to", () => {
  it("is the one listed at the path, not the one whose ID the file holds", async () => {
    // A copied Page's file keeps the ID it was copied with; Nido lists it with its own.
    const { shown, sent, save, saving } = await openForTyping();
    expect(saving.document.pageId).not.toBe(saving.target.id);
    addParagraph(shown, "More");
    await save();
    expect(sent[0]).toMatchObject({ path: saving.target.path, id: saving.target.id });
  });

  it("is none while the Page has no ID listed, though its file holds one", async () => {
    // A copy whose file holds another Page's ID is listed with none until it's given its own.
    const shown = new Editor({
      element: document.createElement("div"),
      extensions: [...pageExtensions(), PageTyping],
      content: pageDocumentToTiptap(document_, links),
      enableInputRules: false,
      enablePasteRules: false,
    });
    editor = shown;
    const target = { nestId: "n", path: "copy.md", id: null };
    const saving: PageSaving = {
      document: document_,
      target,
      name: "copy.md",
      readAgain: vi.fn(),
      readAt: 0,
      links,
    };
    const hook = renderHook(() =>
      usePageSaving(shown, pageDocumentToTiptap(document_, links), saving),
    );
    await vi.advanceTimersByTimeAsync(TYPING_PAUSE_MS);
    expect(hook.result.current).toBe(false);
    expect(pageSaveQueues.get(target)).toBeNull();
  });
});

describe("saving a page title between text saves", () => {
  it("waits for the current text save before saving the title and keeps the edit", async () => {
    const { shown, queue, sent, save } = await openForTyping();
    addParagraph(shown, "Typed before the title");
    queue.saveNow();
    await waitFor(() => expect(sent).toHaveLength(1));

    const order: string[] = [];
    const titled = queue.between(async () => {
      order.push("title");
      return "resources/trip-plan";
    });
    await vi.advanceTimersByTimeAsync(0);
    // Hold the text response to check that the title waits.
    expect(order).toEqual([]);

    // Release the response and check that the text edit survived.
    await save();
    expect(await titled).toBe("resources/trip-plan");
    expect(order).toEqual(["title"]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      edits: [
        {
          blocks: [
            {
              kind: "new",
              data: { type: "paragraph", inline: [{ value: "Typed before the title" }] },
            },
          ],
        },
      ],
    });
    expect(queue.unsaved).toBeNull();
  });

  it("sends edits made during the title save against their original revision", async () => {
    const { shown, queue, sent, save } = await openForTyping();
    let titleSaved = () => {};
    const titled = queue.between(() => new Promise<void>((done) => (titleSaved = done)));
    await vi.advanceTimersByTimeAsync(0);

    addParagraph(shown, "Typed during the title");
    await vi.advanceTimersByTimeAsync(SAVE_AFTER_PAUSE_MS * 2);
    queue.saveNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual([]);

    titleSaved();
    await titled;
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      revision: "r0",
      edits: [
        {
          blocks: [
            {
              kind: "new",
              data: { type: "paragraph", inline: [{ value: "Typed during the title" }] },
            },
          ],
        },
      ],
    });
    // Complete the text save before checking the queue status.
    await save();
    expect(queue.getState().status).toBe("saved");
  });
});
