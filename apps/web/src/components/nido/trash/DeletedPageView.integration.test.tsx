import { compactId } from "@nido/core/addresses";
import type { ApiErrorBody, NestChangeEvent, PageRestoreAnswer } from "@nido/core/content-contract";
import { Editor } from "@tiptap/react";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "@nido/ui";
import { demoAnswers } from "@/demo/demo-answers";
import { stubElementSize } from "@/test/element-size";
import { FakeEventSource } from "@/test/fake-event-source";
import { server } from "@/test/msw-server";
import { firstPage, firstPageTest, renderNido } from "@/test/render-nido";

const nestId = demoAnswers.nest.id;
const nest = `/n/Personal-${compactId(nestId)}`;
const path = "inbox/quick-note.md";
const note = demoAnswers.byPath[path]!;
const id = note.id!;
const address = `${nest}/p/quick-note-${compactId(id)}`;
const loaded = demoAnswers.documents[path]!;

/** Sends `event` down the Nest's change stream, as the API does when something changes on disk. */
function change(event: NestChangeEvent) {
  const stream = FakeEventSource.instances.find((source) => source.url.endsWith("/events"));
  if (!stream) throw new Error("The Nest's change stream isn't open.");
  act(() => stream.emit("change", event));
}

/** The Page's editor, as Tiptap keeps it on its element. */
function pageEditor(): Editor {
  const element = document.querySelector(".nido-page-content .ProseMirror");
  const editor: unknown = element && Reflect.get(element, "editor");
  if (!(editor instanceof Editor)) throw new Error("No Page editor.");
  return editor;
}

/**
 * The Page's file is gone until a restore puts it back: its read by ID says so and saves find
 * nothing. Each restore is noted and answered with `answer`.
 */
function removeFile(answer: () => PageRestoreAnswer) {
  let gone = true;
  const restores: unknown[] = [];
  server.use(
    http.get(`/v1/items/${id}`, () =>
      gone
        ? HttpResponse.json<ApiErrorBody>(
            {
              error: {
                code: "item-not-found",
                nestId,
                lastKnownPath: path,
                nearestExistingParent: "inbox",
              },
            },
            { status: 404 },
          )
        : undefined,
    ),
    http.post("/v1/nests/:nestId/items/document/edits", () =>
      gone ? HttpResponse.json({ status: "not-found" }, { status: 404 }) : undefined,
    ),
    http.post("/v1/nests/:nestId/items/document/restore", async ({ request }) => {
      restores.push(await request.json());
      const answered = answer();
      if (answered.status === "restored" || "restored" in answered) gone = false;
      return HttpResponse.json(answered, { status: answered.status === "restored" ? 201 : 409 });
    }),
  );
  return { restores };
}

const restored = (at: string, beside = false): PageRestoreAnswer => ({
  status: "restored",
  nestId,
  path: at,
  beside,
  revision: "r2",
  change: { from: 0, to: 0, text: "" },
  retake: [],
});

const bar = () => screen.findByRole("status", { name: "Trash" }, firstPage);

/** The toast's message, once one shows. */
const toastText = () =>
  waitFor(() => {
    const shown = [...document.querySelectorAll("[data-slot=toast-title]")]
      .map(({ textContent }) => textContent)
      .find((text) => text?.startsWith("Restored") || text?.startsWith("The name "));
    if (!shown) throw new Error("No toast yet.");
    return shown;
  });

beforeEach(() => {
  stubElementSize();
  vi.stubGlobal("EventSource", FakeEventSource);
});

afterEach(() => {
  cleanup();
  toast.close();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  FakeEventSource.reset();
});

describe("a Page deleted outside Nido while it's open", firstPageTest, () => {
  it("keeps the text typed since, read-only under the bar, and Restore brings the file back with it", async () => {
    renderNido(address);
    expect(await screen.findByText("A note without frontmatter.", {}, firstPage)).toBeVisible();
    await waitFor(() => expect(pageEditor().isEditable).toBe(true));

    const { restores } = removeFile(() => restored(path));
    act(() => {
      const editor = pageEditor();
      editor.commands.insertContentAt(editor.state.doc.content.size - 1, " Kept words.");
    });
    change({ type: "deleted", id, path });

    expect(await bar()).toHaveTextContent("This item was deleted.");
    // The status that was already mounted says so too: screen readers read a status that
    // changes, not always one that appears with its words.
    expect(
      [...document.querySelectorAll("p.sr-only[role=status]")].map(
        ({ textContent }) => textContent,
      ),
    ).toContain("This item was deleted.");
    expect(screen.getByText("A note without frontmatter. Kept words.")).toBeVisible();
    expect(pageEditor().isEditable).toBe(false);
    // Only the breadcrumb: no Mode, no More actions.
    expect(screen.queryByRole("button", { name: "More actions" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Mode" })).toBeNull();
    // Its tab stays.
    expect(screen.getByRole("tab", { name: /quick-note/ })).toBeInTheDocument();

    fireEvent.click(within(await bar()).getByRole("button", { name: "Restore" }));
    expect(await toastText()).toBe(`Restored ${path}`);
    expect(restores).toEqual([
      {
        path,
        // Restore with the page’s original reading so the API can find its parent folder after a
        // move.
        seen: "demo.0",
        id,
        startText: loaded.text,
        startBom: false,
        edits: [expect.objectContaining({ parent: null, from: 0, to: 1 })],
      },
    ]);
    await waitFor(() => expect(screen.queryByRole("status", { name: "Trash" })).toBeNull());
    expect(await screen.findByText("A note without frontmatter.")).toBeVisible();
  });

  it("comes back as name (restored) when its place is taken, without asking", async () => {
    renderNido(address);
    await screen.findByText("A note without frontmatter.", {}, firstPage);
    removeFile(() => restored("inbox/quick-note (restored).md", true));
    change({ type: "deleted", id, path });
    fireEvent.click(within(await bar()).getByRole("button", { name: "Restore" }));
    expect(await toastText()).toBe("Restored as inbox/quick-note (restored).md");
    expect(screen.queryByRole("dialog", { name: /already exists/ })).toBeNull();
  });

  it("says it's restored when it came back from the trash though its edits weren't saved yet", async () => {
    renderNido(address);
    await screen.findByText("A note without frontmatter.", {}, firstPage);
    const beside = "inbox/quick-note (restored).md";
    removeFile(() => ({ status: "read-only", restored: { path: beside, beside: true } }));
    change({ type: "deleted", id, path });
    fireEvent.click(within(await bar()).getByRole("button", { name: "Restore" }));
    expect(await toastText()).toBe(`Restored as ${beside}`);
    await waitFor(() => expect(screen.queryByRole("status", { name: "Trash" })).toBeNull());
  });

  it("keeps the bar when Restore fails, says why, and lets it be tried again", async () => {
    renderNido(address);
    await screen.findByText("A note without frontmatter.", {}, firstPage);
    const { restores } = removeFile(() => ({ status: "names-taken" }));
    change({ type: "deleted", id, path });
    const restore = within(await bar()).getByRole("button", { name: "Restore" });
    fireEvent.click(restore);
    // An error's toast stays until closed.
    expect(await toastText()).toBe(
      `The name ${path.replace(/\.md$/, " (restored).md")} and all its numbered alternatives are taken.`,
    );
    expect(await bar()).toBeInTheDocument();
    await waitFor(() => expect(restore).toBeEnabled());
    fireEvent.click(restore);
    await waitFor(() => expect(restores).toHaveLength(2));
  });

  it("shows the deleted-item page for a Page this window never loaded", async () => {
    removeFile(() => restored(path));
    renderNido(address);
    expect(
      await screen.findByText(
        (_, element) =>
          element?.tagName === "P" &&
          element.textContent === "This item was deleted from Personal / inbox.",
        {},
        firstPage,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Restore" })).toBeNull();
  });
});
