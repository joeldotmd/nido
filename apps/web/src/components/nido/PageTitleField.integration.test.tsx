import { compactId } from "@nido/core/addresses";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { toast } from "@nido/ui";
import { demoAnswers } from "@/demo/demo-answers";
import { stubElementSize } from "@/test/element-size";
import { server } from "@/test/msw-server";
import { firstPage, firstPageTest, renderNido } from "@/test/render-nido";
import { titleSavesSettled } from "@/api/readings";
import { movesSoFar, titleMoved } from "@/test/move-labels";
import { forgetSteps } from "./undo/undo-list";
import { isMacPlatform } from "./use-show-hidden";

const nest = `/n/Personal-${compactId(demoAnswers.nest.id)}`;
const made = "resources/manual-page";
const manualPage = `${nest}/p/manual-page-${compactId(demoAnswers.byPath[made]?.id ?? "")}`;

/** Records each title sent, and answers with `answer`, or the page renamed to `trip-plan`. */
function answerTitles(answer?: () => Response): unknown[] {
  const sent: unknown[] = [];
  server.use(
    http.post("/v1/nests/:nestId/items/title", async ({ request }) => {
      sent.push(await request.json());
      return (
        answer?.() ??
        HttpResponse.json(
          { path: "resources/trip-plan", moved: true, changeId: "change-1" },
          titleMoved(),
        )
      );
    }),
  );
  return sent;
}

async function titleField(): Promise<HTMLTextAreaElement> {
  return screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Title" }, firstPage);
}

beforeEach(() => stubElementSize());

afterEach(async () => {
  // Install the handler before cleanup because unmounting the field can send a title save.
  answerTitles();
  cleanup();
  await titleSavesSettled();
  toast.close();
  forgetSteps();
  localStorage.clear();
});

describe("A page's title", () => {
  it("is a field in its heading, holding the title", firstPageTest, async () => {
    renderNido(manualPage);
    const field = await titleField();
    expect(field.value).toBe("Manual Page");
    expect(field.closest("h1")).toHaveClass("nido-page-title");
  });

  it("saves on Enter and moves to the text", firstPageTest, async () => {
    const sent = answerTitles();
    renderNido(manualPage);
    const field = await titleField();
    const article = field.closest("article");
    const text = await waitFor(() => {
      const found = article?.querySelector<HTMLElement>('[contenteditable="true"]');
      if (!found) throw new Error("The page's text isn't in yet.");
      return found;
    }, firstPage);
    field.focus();
    fireEvent.change(field, { target: { value: "  Trip plan " } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(sent).toEqual([{ path: made, seen: "demo.0", title: "Trip plan" }]));
    expect(text).toHaveFocus();
  });

  it(
    "focuses the editor when it loads if the user pressed Enter in the title first",
    firstPageTest,
    async () => {
      const sent = answerTitles();
      let release = () => {};
      const held = new Promise<void>((done) => (release = done));
      const document = demoAnswers.documents[made];
      server.use(
        http.get("/v1/nests/:nestId/items/document", async () => {
          await held;
          return HttpResponse.json(document);
        }),
      );
      renderNido(manualPage);
      const field = await titleField();
      const article = field.closest("article");
      expect(article?.querySelector('[contenteditable="true"]')).toBeNull();
      field.focus();
      fireEvent.change(field, { target: { value: "Trip plan" } });
      fireEvent.keyDown(field, { key: "Enter" });
      await waitFor(() => expect(sent).toHaveLength(1));
      expect(field).toHaveFocus();

      release();
      await waitFor(
        () => expect(article?.querySelector('[contenteditable="true"]')).toHaveFocus(),
        firstPage,
      );
    },
  );

  it(
    "keeps focus in the title if the user continues typing before the editor loads",
    firstPageTest,
    async () => {
      answerTitles();
      let release = () => {};
      const held = new Promise<void>((done) => (release = done));
      const document = demoAnswers.documents[made];
      server.use(
        http.get("/v1/nests/:nestId/items/document", async () => {
          await held;
          return HttpResponse.json(document);
        }),
      );
      renderNido(manualPage);
      const field = await titleField();
      field.focus();
      fireEvent.change(field, { target: { value: "Trip plan" } });
      fireEvent.keyDown(field, { key: "Enter" });
      fireEvent.change(field, { target: { value: "Trip plans" } });
      release();
      const article = field.closest("article");
      await waitFor(
        () => expect(article?.querySelector('[contenteditable="true"]')).not.toBeNull(),
        firstPage,
      );
      expect(field).toHaveFocus();
    },
  );

  it(
    "keeps the title focused and the error visible when the editor loads after a failed save",
    firstPageTest,
    async () => {
      const sent = answerTitles(() =>
        HttpResponse.json(
          { error: { code: "reserved-name", message: "`con` is a reserved name on Windows" } },
          { status: 400 },
        ),
      );
      let release = () => {};
      const held = new Promise<void>((done) => (release = done));
      const document = demoAnswers.documents[made];
      server.use(
        http.get("/v1/nests/:nestId/items/document", async () => {
          await held;
          return HttpResponse.json(document);
        }),
      );
      renderNido(manualPage);
      const field = await titleField();
      field.focus();
      fireEvent.change(field, { target: { value: "CON" } });
      fireEvent.keyDown(field, { key: "Enter" });
      const alert = await screen.findByRole("alert");
      release();
      const article = field.closest("article");
      await waitFor(
        () => expect(article?.querySelector('[contenteditable="true"]')).not.toBeNull(),
        firstPage,
      );
      expect(field).toHaveFocus();
      expect(alert.isConnected).toBe(true);
      expect(sent).toHaveLength(1);
    },
  );

  it("saves when clicking away, once", firstPageTest, async () => {
    const sent = answerTitles();
    renderNido(manualPage);
    const field = await titleField();
    field.focus();
    fireEvent.change(field, { target: { value: "Trip plan" } });
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.blur(field);
    await waitFor(() => expect(sent).toHaveLength(1));
  });

  it(
    "undoes a saved title outside the field even if the page data never showed the new title",
    firstPageTest,
    async () => {
      const sent = answerTitles();
      const undone: unknown[] = [];
      server.use(
        http.post("/v1/nests/:nestId/undos", async ({ request }) => {
          undone.push(await request.json());
          return HttpResponse.json({ id: "undo-1" }, { status: 202 });
        }),
        http.get("/v1/nests/:nestId/undos/:id", () =>
          HttpResponse.json({ id: "undo-1", state: "complete", undid: "", steps: [] }),
        ),
      );
      const undo = (target: Element) =>
        fireEvent.keyDown(target, {
          code: "KeyZ",
          key: "z",
          ...(isMacPlatform() ? { metaKey: true } : { ctrlKey: true }),
        });
      renderNido(manualPage);
      const field = await titleField();
      field.focus();
      fireEvent.change(field, { target: { value: "Trip plan" } });
      fireEvent.blur(field);
      // Undo in the title field belongs to the field. It mustn’t send a request to undo the saved
      // title.
      undo(field);
      await waitFor(() => expect(sent).toHaveLength(1));
      expect(screen.queryByText(/^Renamed/)).toBeNull();
      expect(undone).toHaveLength(0);
      undo(document.body);
      await waitFor(() => expect(undone).toMatchObject([{ changeId: "change-1" }]));
      expect(await screen.findByText("Renamed “Trip plan” to “Manual Page”")).toBeInTheDocument();
      expect(field.value).toBe("Manual Page");
    },
  );

  it("puts the saved title back on Escape, sending nothing", firstPageTest, async () => {
    const sent = answerTitles();
    renderNido(manualPage);
    const field = await titleField();
    field.focus();
    fireEvent.change(field, { target: { value: "Trip plan" } });
    fireEvent.keyDown(field, { key: "Escape" });
    expect(field.value).toBe("Manual Page");
    fireEvent.blur(field);
    expect(sent).toEqual([]);
  });

  it("doesn't save an empty title: the saved one comes back", firstPageTest, async () => {
    const sent = answerTitles();
    renderNido(manualPage);
    const field = await titleField();
    field.focus();
    fireEvent.change(field, { target: { value: "   " } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(field.value).toBe("Manual Page");
    expect(sent).toEqual([]);
  });

  it("keeps a title one line: a pasted line break becomes a space", firstPageTest, async () => {
    renderNido(manualPage);
    const field = await titleField();
    fireEvent.change(field, { target: { value: "Trip\nplan" } });
    expect(field.value).toBe("Trip plan");
  });

  it(
    "keeps the typed title and shows the reserved name error below the field",
    firstPageTest,
    async () => {
      const message =
        "Unable to rename `resources/manual-page`: `con` is a reserved name on Windows";
      const sent = answerTitles(() =>
        HttpResponse.json(
          { error: { code: "reserved-name", message, folderName: "con" } },
          { status: 400 },
        ),
      );
      renderNido(manualPage);
      const field = await titleField();
      field.focus();
      fireEvent.change(field, { target: { value: "CON" } });
      fireEvent.keyDown(field, { key: "Enter" });
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(
        "“con” is a reserved name on Windows. Try a different title.",
      );
      expect(field.closest("h1")).toContainElement(alert);
      expect(field).toHaveAttribute("aria-invalid", "true");
      expect(field.value).toBe("CON");
      expect(sent).toHaveLength(1);
      // Typing again clears it.
      fireEvent.change(field, { target: { value: "Contacts" } });
      expect(screen.queryByRole("alert")).toBeNull();
    },
  );

  it(
    "stays a plain heading for a plain Markdown file, which has no title",
    firstPageTest,
    async () => {
      const id = demoAnswers.byPath["inbox/quick-note.md"]?.id ?? "";
      renderNido(`${nest}/p/quick-note-${compactId(id)}`);
      expect(await screen.findByText("A note without frontmatter.", {}, firstPage)).toBeVisible();
      expect(screen.queryByRole("textbox", { name: "Title" })).toBeNull();
    },
  );

  it("shows a read-only heading for a Markdown file in a Collection", firstPageTest, async () => {
    const path = "inbox/quick-note.md";
    const id = demoAnswers.byPath[path]?.id ?? "";
    const details = demoAnswers.byId[id];
    if (details === undefined) throw new Error(`No demo item for ${path}`);
    // Give the Markdown file a title, as the API does for files in a Collection.
    const summary = { ...details.summary, title: "Quick note" };
    server.use(
      http.get(`/v1/items/${id}`, () => HttpResponse.json({ ...details, summary }, movesSoFar())),
      http.get("/v1/nests/:nestId/items/by-path", () => HttpResponse.json(summary, movesSoFar())),
    );
    renderNido(`${nest}/p/quick-note-${compactId(id)}`);
    expect(await screen.findByRole("heading", { name: "Quick note" }, firstPage)).toBeVisible();
    expect(screen.queryByRole("textbox", { name: "Title" })).toBeNull();
  });
});

describe("A new page", () => {
  it("opens with its title selected, ready to type over", firstPageTest, async () => {
    server.use(
      http.post("/v1/nests/:nestId/items/create", () =>
        HttpResponse.json({ path: made }, { status: 201, ...movesSoFar() }),
      ),
    );
    renderNido(nest);
    fireEvent.click(await screen.findByRole("button", { name: "Add" }, firstPage));
    fireEvent.click(await screen.findByRole("menuitem", { name: "New page" }));
    const field = await titleField();
    await waitFor(() => expect(field).toHaveFocus());
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, field.value.length]);
    // Only the page just made: opening it again doesn't select its title.
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it(
    "selects the title when the parent folder is renamed before the new page opens",
    firstPageTest,
    async () => {
      const summary = demoAnswers.byPath[made];
      if (summary === undefined) throw new Error(`No demo item for ${made}`);
      const asked: (string | null)[] = [];
      server.use(
        http.post("/v1/nests/:nestId/items/create", () =>
          HttpResponse.json({ path: "plans/untitled" }, { status: 201, ...movesSoFar() }),
        ),
        // The parent folder was renamed before the page opened. Only a lookup with the reading from
        // the create response can find the page.
        http.get("/v1/nests/:nestId/items/by-path", ({ request }) => {
          const url = new URL(request.url);
          if (url.searchParams.get("path") !== "plans/untitled") return undefined;
          const seen = url.searchParams.get("seen");
          asked.push(seen);
          return seen === "demo.0"
            ? HttpResponse.json(summary, titleMoved())
            : HttpResponse.json({ error: { code: "not-found" } }, { status: 404 });
        }),
      );
      renderNido(nest);
      fireEvent.click(await screen.findByRole("button", { name: "Add" }, firstPage));
      fireEvent.click(await screen.findByRole("menuitem", { name: "New page" }));
      const field = await titleField();
      await waitFor(() => expect(field).toHaveFocus());
      expect([field.selectionStart, field.selectionEnd]).toEqual([0, field.value.length]);
      expect(asked[0]).toBe("demo.0");
    },
  );
});

/**
 * Refuses each create: the folder has gone. With `held`, the refusal waits until the function it
 * gives is called.
 */
function refuseCreates({ held = false } = {}): () => void {
  let release = () => {};
  const answered = held ? new Promise<void>((done) => (release = done)) : Promise.resolve();
  server.use(
    http.post("/v1/nests/:nestId/items/create", async () => {
      await answered;
      return HttpResponse.json(
        {
          error: {
            code: "folder-not-found",
            message: "Unable to create: the folder `gone` doesn't exist",
          },
        },
        { status: 400 },
      );
    }),
  );
  return release;
}

describe("When creating a page from a menu fails", () => {
  it("gives focus back to the row it was chosen on", async () => {
    refuseCreates();
    renderNido(nest);
    const explorer = await screen.findByRole("navigation", { name: "Explorer" });
    const row = await within(explorer).findByRole("button", { name: "inbox" });
    // A right click focuses the row first, as in a browser.
    row.focus();
    fireEvent.contextMenu(row, { clientX: 10, clientY: 10 });
    fireEvent.click(await screen.findByRole("menuitem", { name: "New page" }));
    expect(await screen.findByText(/The folder/)).toHaveTextContent(
      "The folder gone doesn't exist.",
    );
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await waitFor(() => expect(row).toHaveFocus());
  });

  it("returns focus to the row if creation fails after the menu closes", async () => {
    const refuse = refuseCreates({ held: true });
    renderNido(nest);
    const explorer = await screen.findByRole("navigation", { name: "Explorer" });
    const row = await within(explorer).findByRole("button", { name: "inbox" });
    row.focus();
    fireEvent.contextMenu(row, { clientX: 10, clientY: 10 });
    fireEvent.click(await screen.findByRole("menuitem", { name: "New page" }));
    // The menu leaves focus for the title that would open.
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(row).not.toHaveFocus();
    refuse();
    expect(await screen.findByText(/The folder/)).toHaveTextContent(
      "The folder gone doesn't exist.",
    );
    await waitFor(() => expect(row).toHaveFocus());
  });

  it("gives focus back to the Explorer's New", async () => {
    refuseCreates();
    renderNido(nest);
    const newButton = await screen.findByRole("button", { name: "New" });
    fireEvent.click(newButton);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Page" }));
    expect(await screen.findByText(/The folder/)).toHaveTextContent(
      "The folder gone doesn't exist.",
    );
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await waitFor(() => expect(newButton).toHaveFocus());
  });

  it("gives focus back to the card's More actions", async () => {
    refuseCreates();
    const card = demoAnswers.byPath.projects;
    renderNido(`${nest}/d/projects-${compactId(card?.id ?? "")}`);
    const more = await screen.findByRole("button", { name: "More actions for general-project" });
    fireEvent.click(more);
    fireEvent.click(await screen.findByRole("menuitem", { name: "New page" }));
    expect(await screen.findByText(/The folder/)).toHaveTextContent(
      "The folder gone doesn't exist.",
    );
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await waitFor(() => expect(more).toHaveFocus());
  });
});

describe("Saving titles in sequence and leaving a page", () => {
  const syntaxTour = `${nest}/p/syntax-tour-${compactId(demoAnswers.byPath["resources/syntax-tour"]?.id ?? "")}`;

  /** Wait for `hold` before returning the folder path derived from the submitted title. */
  function answerInTurn(hold: (title: string) => Promise<void> = async () => {}) {
    const sent: { path: string; title: string }[] = [];
    const answered: string[] = [];
    server.use(
      http.post("/v1/nests/:nestId/items/title", async ({ request }) => {
        const body = (await request.json()) as { path: string; title: string };
        sent.push(body);
        await hold(body.title);
        answered.push(body.title);
        const path = `resources/${body.title.toLowerCase().replaceAll(" ", "-")}`;
        return HttpResponse.json(
          { path, moved: true, changeId: `change-${sent.length}` },
          titleMoved(),
        );
      }),
    );
    return { sent, answered };
  }

  function held() {
    let release = () => {};
    const promise = new Promise<void>((done) => (release = done));
    return { promise, release };
  }

  /** Submit `first` with Enter and `second` by moving focus out of the field. */
  async function twoTitles(field: HTMLTextAreaElement, first: string, second: string) {
    field.focus();
    fireEvent.change(field, { target: { value: first } });
    fireEvent.keyDown(field, { key: "Enter" });
    field.focus();
    fireEvent.change(field, { target: { value: second } });
    fireEvent.blur(field);
  }

  it(
    "waits for the first save, then sends the second with the path and reading the page was read with",
    firstPageTest,
    async () => {
      const first = held();
      const { sent, answered } = answerInTurn((title) =>
        title === "Trip" ? first.promise : Promise.resolve(),
      );
      renderNido(manualPage);
      const field = await titleField();
      await twoTitles(field, "Trip", "Trip plan");
      await waitFor(() => expect(sent).toHaveLength(1));
      await new Promise((done) => setTimeout(done, 100));
      expect(sent).toHaveLength(1);
      first.release();
      await waitFor(() => expect(answered).toEqual(["Trip", "Trip plan"]));
      expect(sent).toEqual([
        { path: made, seen: "demo.0", title: "Trip" },
        // The API can follow the first rename from the original reading.
        { path: made, seen: "demo.0", title: "Trip plan" },
      ]);
    },
  );

  it("queues title saves before the editor loads", firstPageTest, async () => {
    const first = held();
    const { sent, answered } = answerInTurn((title) =>
      title === "Trip" ? first.promise : Promise.resolve(),
    );
    const text = held();
    const document = demoAnswers.documents[made];
    server.use(
      http.get("/v1/nests/:nestId/items/document", async () => {
        await text.promise;
        return HttpResponse.json(document);
      }),
    );
    renderNido(manualPage);
    const field = await titleField();
    expect(field.closest("article")?.querySelector('[contenteditable="true"]')).toBeNull();
    await twoTitles(field, "Trip", "Trip plan");
    await waitFor(() => expect(sent).toHaveLength(1));
    await new Promise((done) => setTimeout(done, 100));
    expect(sent).toHaveLength(1);
    first.release();
    await waitFor(() => expect(answered).toEqual(["Trip", "Trip plan"]));
    expect(sent[1]).toEqual({ path: made, seen: "demo.0", title: "Trip plan" });
    // Wait for the editor to load so the document request finishes before cleanup.
    text.release();
    await waitFor(
      () =>
        expect(field.closest("article")?.querySelector('[contenteditable="true"]')).not.toBeNull(),
      firstPage,
    );
  });

  it("saves the edit when navigation removes the focused title field", firstPageTest, async () => {
    const { sent } = answerInTurn();
    const router = renderNido(manualPage);
    const field = await titleField();
    field.focus();
    fireEvent.change(field, { target: { value: "Trip plan" } });
    await act(() => router.navigate({ href: syntaxTour }));
    await waitFor(() => expect(sent).toEqual([{ path: made, seen: "demo.0", title: "Trip plan" }]));
  });

  it(
    "skips canceled and unchanged titles on exit and never resends a title submitted with Enter",
    firstPageTest,
    async () => {
      const { sent } = answerInTurn();
      const router = renderNido(manualPage);
      let field = await titleField();
      fireEvent.change(field, { target: { value: "Trip plan" } });
      fireEvent.keyDown(field, { key: "Escape" });
      await act(() => router.navigate({ href: syntaxTour }));
      await act(() => router.navigate({ href: manualPage }));
      field = await titleField();
      await act(() => router.navigate({ href: syntaxTour }));
      await act(() => router.navigate({ href: manualPage }));
      field = await titleField();
      field.focus();
      fireEvent.change(field, { target: { value: "Trip plan" } });
      fireEvent.keyDown(field, { key: "Enter" });
      await act(() => router.navigate({ href: syntaxTour }));
      await waitFor(() => expect(sent).toHaveLength(1));
      await new Promise((done) => setTimeout(done, 100));
      expect(sent).toEqual([{ path: made, seen: "demo.0", title: "Trip plan" }]);
    },
  );

  it(
    "shows the page name and reason in a toast when a title save fails after navigation",
    firstPageTest,
    async () => {
      const answer = held();
      server.use(
        http.post("/v1/nests/:nestId/items/title", async () => {
          await answer.promise;
          return HttpResponse.json(
            { error: { code: "reserved-name", message: "`con` is a reserved name on Windows" } },
            { status: 400 },
          );
        }),
      );
      const router = renderNido(manualPage);
      const field = await titleField();
      field.focus();
      fireEvent.change(field, { target: { value: "CON" } });
      fireEvent.blur(field);
      await act(() => router.navigate({ href: syntaxTour }));
      answer.release();
      expect(
        await screen.findByText("There was a problem saving the title for “Manual Page”."),
      ).toBeVisible();
      expect(
        screen.getByText("This name is reserved on Windows. Try a different title."),
      ).toBeVisible();
    },
  );

  it.each([
    [
      "a server error",
      "Reopen the page and check the title before trying again.",
      () => HttpResponse.json({ error: { code: "internal" } }, { status: 500 }),
    ],
    [
      "a lost connection",
      "When you're back online, reopen the page and check its title.",
      () => HttpResponse.error(),
    ],
  ])(
    "shows the reopen line in the toast when a title save fails after navigation with %s",
    async (_, line, answerWith) => {
      const answer = held();
      server.use(
        http.post("/v1/nests/:nestId/items/title", async () => {
          await answer.promise;
          return answerWith();
        }),
      );
      const router = renderNido(manualPage);
      const field = await titleField();
      field.focus();
      fireEvent.change(field, { target: { value: "Trip plan" } });
      fireEvent.blur(field);
      await act(() => router.navigate({ href: syntaxTour }));
      answer.release();
      expect(
        await screen.findByText("There was a problem saving the title for “Manual Page”."),
      ).toBeVisible();
      expect(screen.getByText(line)).toBeVisible();
    },
    firstPageTest.timeout,
  );

  it(
    "trims trailing spaces from both the displayed and submitted title",
    firstPageTest,
    async () => {
      const { sent } = answerInTurn();
      renderNido(manualPage);
      const field = await titleField();
      field.focus();
      fireEvent.change(field, { target: { value: "Trip plan  " } });
      fireEvent.keyDown(field, { key: "Enter" });
      expect(field.value).toBe("Trip plan");
      await waitFor(() =>
        expect(sent).toEqual([{ path: made, seen: "demo.0", title: "Trip plan" }]),
      );
    },
  );
});

describe("Retrying title saves and using a page while its title changes", () => {
  const syntaxTour = `${nest}/p/syntax-tour-${compactId(demoAnswers.byPath["resources/syntax-tour"]?.id ?? "")}`;

  /**
   * Record each request and return the supplied responses in order. Simulate successful renames
   * once they run out.
   */
  function answerWith(...answers: (() => Response)[]) {
    const sent: { path: string; title: string }[] = [];
    server.use(
      http.post("/v1/nests/:nestId/items/title", async ({ request }) => {
        const body = (await request.json()) as { path: string; title: string };
        sent.push(body);
        const answer = answers[sent.length - 1];
        if (answer) return answer();
        const path = `resources/${body.title.toLowerCase().replaceAll(" ", "-")}`;
        return HttpResponse.json(
          { path, moved: true, changeId: `change-${sent.length}` },
          titleMoved(),
        );
      }),
    );
    return sent;
  }

  const serverError = () =>
    HttpResponse.json({ error: { code: "internal", message: "Disk error" } }, { status: 500 });
  const nameReserved = () =>
    HttpResponse.json(
      { error: { code: "reserved-name", message: "`con` is a reserved name on Windows" } },
      { status: 400 },
    );
  const waitALittle = () => new Promise((done) => setTimeout(done, 100));

  function held() {
    let release = () => {};
    const promise = new Promise<void>((done) => (release = done));
    return { promise, release };
  }

  it(
    "retries a failed title save on Enter, blur, and navigation after a server error",
    firstPageTest,
    async () => {
      const sent = answerWith(serverError, serverError, serverError);
      const router = renderNido(manualPage);
      const field = await titleField();
      field.focus();
      fireEvent.change(field, { target: { value: "Trip plan" } });
      fireEvent.keyDown(field, { key: "Enter" });
      expect(await screen.findByRole("alert")).toHaveTextContent("Check the title and try again.");
      field.focus();
      fireEvent.keyDown(field, { key: "Enter" });
      await waitFor(() => expect(sent).toHaveLength(2));
      await screen.findByRole("alert");
      field.focus();
      fireEvent.blur(field);
      await waitFor(() => expect(sent).toHaveLength(3));
      await screen.findByRole("alert");
      await act(() => router.navigate({ href: syntaxTour }));
      await waitFor(() => expect(sent).toHaveLength(4));
      expect(sent.map((body) => body.title)).toEqual(Array(4).fill("Trip plan"));
    },
  );

  it(
    "retries a rejected title on Enter but skips it on blur and navigation",
    firstPageTest,
    async () => {
      const sent = answerWith(nameReserved, nameReserved);
      const router = renderNido(manualPage);
      const field = await titleField();
      field.focus();
      fireEvent.change(field, { target: { value: "CON" } });
      fireEvent.keyDown(field, { key: "Enter" });
      await screen.findByRole("alert");
      field.focus();
      fireEvent.keyDown(field, { key: "Enter" });
      await waitFor(() => expect(sent).toHaveLength(2));
      await screen.findByRole("alert");
      fireEvent.blur(field);
      await act(() => router.navigate({ href: syntaxTour }));
      await waitALittle();
      expect(sent).toHaveLength(2);
    },
  );

  it(
    "queues the original title when the user restores it during a save",
    firstPageTest,
    async () => {
      const first = held();
      const sent: { path: string; title: string }[] = [];
      server.use(
        http.post("/v1/nests/:nestId/items/title", async ({ request }) => {
          const body = (await request.json()) as { path: string; title: string };
          sent.push(body);
          if (body.title === "Trip") await first.promise;
          const path = `resources/${body.title.toLowerCase().replaceAll(" ", "-")}`;
          return HttpResponse.json(
            { path, moved: true, changeId: `change-${sent.length}` },
            titleMoved(),
          );
        }),
      );
      renderNido(manualPage);
      const field = await titleField();
      field.focus();
      fireEvent.change(field, { target: { value: "Trip" } });
      fireEvent.keyDown(field, { key: "Enter" });
      field.focus();
      fireEvent.change(field, { target: { value: "Manual Page" } });
      fireEvent.blur(field);
      await waitFor(() => expect(sent).toHaveLength(1));
      first.release();
      await waitFor(() => expect(sent).toHaveLength(2));
      expect(sent[1]).toEqual({ path: made, seen: "demo.0", title: "Manual Page" });
      await titleSavesSettled();
      expect(field.value).toBe("Manual Page");
    },
  );

  it("hides an earlier save error when a newer title is pending", firstPageTest, async () => {
    const first = held();
    const sent: string[] = [];
    server.use(
      http.post("/v1/nests/:nestId/items/title", async ({ request }) => {
        const { title } = (await request.json()) as { title: string };
        sent.push(title);
        if (title === "CON") {
          await first.promise;
          return nameReserved();
        }
        return HttpResponse.json(
          { path: "resources/trip-plan", moved: true, changeId: "c" },
          titleMoved(),
        );
      }),
    );
    renderNido(manualPage);
    const field = await titleField();
    field.focus();
    fireEvent.change(field, { target: { value: "CON" } });
    fireEvent.keyDown(field, { key: "Enter" });
    field.focus();
    fireEvent.change(field, { target: { value: "Trip plan" } });
    fireEvent.blur(field);
    first.release();
    await waitFor(() => expect(sent).toEqual(["CON", "Trip plan"]));
    await titleSavesSettled();
    await waitALittle();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(field).toHaveAttribute("aria-invalid", "false");
    expect(field.value).toBe("Trip plan");
  });

  /** Edit the title and blur the field, then hold the response until the test releases it. */
  async function titleHeld(title: string) {
    const answer = held();
    server.use(
      http.post("/v1/nests/:nestId/items/title", async () => {
        await answer.promise;
        return HttpResponse.json(
          { path: "resources/trip-plan", moved: true, changeId: "c" },
          titleMoved(),
        );
      }),
    );
    renderNido(manualPage);
    const field = await titleField();
    field.focus();
    fireEvent.change(field, { target: { value: title } });
    fireEvent.blur(field);
    return answer;
  }

  /** Wait for the page's row in Explorer using its folder name. */
  async function pageRow() {
    const explorer = within(await screen.findByRole("navigation", { name: "Explorer" }));
    await explorer.findByRole("button", { name: "More actions for manual-page" }, firstPage);
    return explorer;
  }

  it(
    "creates a child page at once while the parent's title saves, with the folder's reading",
    firstPageTest,
    async () => {
      const answer = await titleHeld("Trip plan");
      const asked: { folder: string }[] = [];
      server.use(
        http.post("/v1/nests/:nestId/items/create", async ({ request }) => {
          asked.push((await request.json()) as { folder: string });
          return HttpResponse.json(
            { path: "resources/trip-plan/untitled" },
            { status: 201, ...movesSoFar() },
          );
        }),
      );
      const explorer = await pageRow();
      fireEvent.click(explorer.getByRole("button", { name: "New page in manual-page" }));
      // Send the create request before the title save returns. The API can follow the rename.
      await waitFor(() => expect(asked).toHaveLength(1));
      expect(asked[0]).toMatchObject({ folder: made, folderSeen: "demo.0" });
      answer.release();
    },
  );

  it(
    "requests a new page in another folder before the pending title save finishes",
    firstPageTest,
    async () => {
      const answer = await titleHeld("Trip plan");
      const asked: { folder: string }[] = [];
      server.use(
        http.post("/v1/nests/:nestId/items/create", async ({ request }) => {
          asked.push((await request.json()) as { folder: string });
          return HttpResponse.json({ path: "inbox/untitled" }, { status: 201, ...movesSoFar() });
        }),
      );
      const explorer = await pageRow();
      // Keep the title save pending until the create request reaches the server.
      fireEvent.click(explorer.getByRole("button", { name: "New page in inbox" }));
      await waitFor(() => expect(asked).toHaveLength(1));
      expect(asked[0]?.folder).toBe("inbox");
      answer.release();
    },
  );

  it(
    "creates the child page in the original folder when the parent title is rejected",
    firstPageTest,
    async () => {
      server.use(http.post("/v1/nests/:nestId/items/title", () => nameReserved()));
      const asked: { folder: string }[] = [];
      server.use(
        http.post("/v1/nests/:nestId/items/create", async ({ request }) => {
          asked.push((await request.json()) as { folder: string });
          return HttpResponse.json({ path: `${made}/untitled` }, { status: 201, ...movesSoFar() });
        }),
      );
      renderNido(manualPage);
      const field = await titleField();
      field.focus();
      fireEvent.change(field, { target: { value: "CON" } });
      fireEvent.blur(field);
      const explorer = await pageRow();
      fireEvent.click(explorer.getByRole("button", { name: "New page in manual-page" }));
      await waitFor(() => expect(asked).toHaveLength(1));
      expect(asked[0]).toMatchObject({ folder: made, folderSeen: "demo.0" });
    },
  );

  it(
    "copies the row's path, and moves to trash at once with its reading, during a title save",
    firstPageTest,
    async () => {
      const copied: string[] = [];
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: async (text: string) => void copied.push(text) },
      });
      const answer = await titleHeld("Trip plan");
      const trashed: { path: string }[] = [];
      server.use(
        http.post("/v1/nests/:nestId/trash", async ({ request }) => {
          trashed.push((await request.json()) as { path: string });
          return HttpResponse.json(
            { error: { code: "not-found", message: "Gone" } },
            { status: 404 },
          );
        }),
      );
      const explorer = await pageRow();
      fireEvent.click(explorer.getByRole("button", { name: "More actions for manual-page" }));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Copy path" }));
      fireEvent.click(explorer.getByRole("button", { name: "More actions for manual-page" }));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Move to trash" }));
      // Copy path uses the path on screen. Move to trash sends that path and its reading
      // immediately so the API can follow the rename.
      await waitFor(() => expect(trashed).toHaveLength(1));
      expect(trashed[0]).toEqual({ path: made, seen: "demo.0" });
      expect(copied).toEqual([made]);
      answer.release();
    },
  );
});
