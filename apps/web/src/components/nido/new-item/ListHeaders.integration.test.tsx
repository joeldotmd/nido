import { compactId } from "@nido/core/addresses";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { demoAnswers } from "@/demo/demo-answers";
import { stubElementSize } from "@/test/element-size";
import { server } from "@/test/msw-server";
import { renderNido } from "@/test/render-nido";

const nestId = demoAnswers.nest.id;
const nest = `/n/Personal-${compactId(nestId)}`;
const CREATE_ROUTE = "/v1/nests/:nestId/items/create";

const filterBox = (name: string) => screen.findByRole("textbox", { name });
/** Opens the Explorer's "New" and picks `kind` from its menu. */
const chooseNew = async (kind: "Folder" | "File") => {
  fireEvent.click(await screen.findByRole("button", { name: "New" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: kind }));
};
/** Makes the screen as narrow as a phone's. */
function phoneWidth() {
  const matchMedia = window.matchMedia.bind(window);
  vi.stubGlobal("matchMedia", (query: string) =>
    query === "(max-width: 639px)"
      ? Object.defineProperty(matchMedia(query), "matches", { value: true })
      : matchMedia(query),
  );
}
/**
 * Waits until the list marks `name` as the shown item, so its tab counts as shown. Each test calls
 * it right after the first render, which draws the whole app: 10s, as RenameProvider's tests allow.
 */
const marked = (name: string, list = "Explorer") =>
  waitFor(
    async () =>
      expect(
        await within(await screen.findByRole("navigation", { name: list })).findByRole("button", {
          name,
        }),
      ).toHaveAttribute("aria-current", "page"),
    { timeout: 10_000 },
  );
const showPages = async () =>
  fireEvent.click(
    within(await screen.findByRole("tablist", { name: "Left panel views" })).getByRole("tab", {
      name: "Pages",
    }),
  );

/** The address of the demo Page at `path`. */
const pageAddress = (path: string) => {
  const item = demoAnswers.byPath[path];
  return `${nest}/p/${item?.name.replace(/\W+/g, "-")}-${compactId(item?.id ?? "")}`;
};

/** Answers each create request with `answer` and keeps the bodies sent. */
function answerCreates(answer: () => Response): unknown[] {
  const bodies: unknown[] = [];
  server.use(
    http.post(CREATE_ROUTE, async ({ request }) => {
      bodies.push(await request.json());
      return answer();
    }),
  );
  return bodies;
}

beforeEach(() => {
  stubElementSize();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("the Explorer's header", () => {
  it("filters by name across the whole Nest, and says when nothing matches", async () => {
    renderNido(nest);
    const filter = await filterBox("Search files");
    fireEvent.change(filter, { target: { value: "notes" } });
    const results = await screen.findByRole("list", { name: "Search results" });
    // notes.txt is in a closed folder: the filter finds it anyway, with its folder.
    expect(within(results).getByRole("button", { name: /^notes\.txt/ })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Explorer" })).toBeNull();

    server.use(
      http.get("/v1/nests/:nestId/items/search", () =>
        HttpResponse.json({ items: [], truncated: false }),
      ),
    );
    fireEvent.change(filter, { target: { value: "no-such-name-anywhere" } });
    expect(await screen.findByText("No matches")).toBeInTheDocument();

    fireEvent.keyDown(filter, { key: "Escape" });
    expect(filter).toHaveValue("");
    expect(await screen.findByRole("navigation", { name: "Explorer" })).toBeInTheDocument();
  });

  it("makes a folder chosen from New in the shown folder, and opens it", async () => {
    const bodies = answerCreates(() =>
      HttpResponse.json(
        { path: "resources/samples/photos" },
        { status: 201, headers: { "nido-move-count": "made.1" } },
      ),
    );
    const notes = demoAnswers.byPath["resources/samples/notes.txt"];
    const router = renderNido(`${nest}/f/notes-txt-${compactId(notes?.id ?? "")}`);
    await marked("notes.txt");
    await chooseNew("Folder");
    const field = await screen.findByRole("textbox", { name: "Name" });
    await waitFor(() => expect(field).toHaveFocus());
    fireEvent.change(field, { target: { value: "photos" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() =>
      expect(bodies).toEqual([
        { kind: "folder", folder: "resources/samples", folderSeen: "demo.0", name: "photos" },
      ]),
    );
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ path: "resources/samples/photos" }),
    );
    expect(router.state.location.state.seen).toBe("made.1");
    expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull();
  });

  it("shows the name field first in the shown folder, opening it when it's closed", async () => {
    const inbox = demoAnswers.byPath["inbox"];
    renderNido(`${nest}/d/inbox-${compactId(inbox?.id ?? "")}`);
    await marked("inbox");
    const explorer = await screen.findByRole("navigation", { name: "Explorer" });
    const arrow = within(explorer).getByRole("button", { name: "inbox contents" });
    expect(arrow).toHaveAttribute("aria-expanded", "false");

    await chooseNew("Folder");
    const field = await within(explorer).findByRole("textbox", { name: "Name" });
    await waitFor(() => expect(field).toHaveFocus());
    expect(arrow).toHaveAttribute("aria-expanded", "true");
    // Its row comes right after inbox's, one level in, before inbox's own items.
    const rows = within(explorer).getAllByRole("listitem");
    const inboxRow = rows.findIndex((row) => within(row).queryByRole("button", { name: "inbox" }));
    const fieldRow = rows[inboxRow + 1];
    expect(fieldRow).toContainElement(field);
    expect(fieldRow).toHaveAttribute("aria-level", "2");
  });

  it("closes the field when its folder closes, and opens the folder again on New", async () => {
    const inbox = demoAnswers.byPath["inbox"];
    renderNido(`${nest}/d/inbox-${compactId(inbox?.id ?? "")}`);
    await marked("inbox");
    const explorer = await screen.findByRole("navigation", { name: "Explorer" });
    const arrow = within(explorer).getByRole("button", { name: "inbox contents" });
    await chooseNew("Folder");
    await within(explorer).findByRole("textbox", { name: "Name" });

    fireEvent.click(arrow);
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull());
    expect(arrow).toHaveAttribute("aria-expanded", "false");

    await chooseNew("File");
    const field = await within(explorer).findByRole("textbox", { name: "Name" });
    await waitFor(() => expect(field).toHaveFocus());
    expect(arrow).toHaveAttribute("aria-expanded", "true");
  });

  it("keeps the field drawn when the tree scrolls it out of view", async () => {
    // Two rows on screen, and a long tree below the field at the Nest's top.
    stubElementSize({ height: 72 });
    localStorage.setItem(
      `nido.openFolders.${nestId}`,
      JSON.stringify(["resources", "resources/samples"]),
    );
    renderNido(nest);
    const explorer = await screen.findByRole("navigation", { name: "Explorer" });
    await within(explorer).findByRole("button", { name: "samples" });
    await chooseNew("File");
    const field = await within(explorer).findByRole("textbox", { name: "Name" });
    fireEvent.change(field, { target: { value: "draft" } });

    explorer.scrollTop = 1000;
    fireEvent.scroll(explorer);
    await waitFor(() =>
      expect(within(explorer).queryByRole("button", { name: "archive" })).toBeNull(),
    );
    expect(field).toBeInTheDocument();
    expect(field).toHaveValue("draft");
  });

  it("makes a folder inside the open Page in folder form, with the field inside its row", async () => {
    const bodies = answerCreates(() =>
      HttpResponse.json({ path: "resources/manual-page/photos" }, { status: 201 }),
    );
    renderNido(pageAddress("resources/manual-page"));
    await marked("manual-page");
    const explorer = await screen.findByRole("navigation", { name: "Explorer" });
    await chooseNew("Folder");
    const field = await within(explorer).findByRole("textbox", { name: "Name" });
    await waitFor(() => expect(field).toHaveFocus());
    expect(within(explorer).getByRole("button", { name: "manual-page contents" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    const rows = within(explorer).getAllByRole("listitem");
    const pageRow = rows.findIndex((row) =>
      within(row).queryByRole("button", { name: "manual-page" }),
    );
    expect(rows[pageRow + 1]).toContainElement(field);
    expect(rows[pageRow + 1]).toHaveAttribute("aria-level", "3");

    fireEvent.change(field, { target: { value: "photos" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() =>
      expect(bodies).toEqual([
        { kind: "folder", folder: "resources/manual-page", folderSeen: "demo.0", name: "photos" },
      ]),
    );
  });

  it("shows the field over the list when its folder isn't in the tree", async () => {
    // Inside a hidden folder, which the tree leaves out while hidden files aren't shown.
    const notes = demoAnswers.byPath[".archive/old-project/notes"];
    renderNido(`${nest}/d/notes-${compactId(notes?.id ?? "")}`);
    await screen.findByRole("heading", { name: "notes", level: 1 }, { timeout: 10_000 });
    const explorer = await screen.findByRole("navigation", { name: "Explorer" });
    await chooseNew("Folder");
    const field = await screen.findByRole("textbox", { name: "Name" });
    await waitFor(() => expect(field).toHaveFocus());
    expect(explorer).not.toContainElement(field);
  });

  it("makes a file at the Nest's top when the Nest's top shows", async () => {
    const bodies = answerCreates(() => HttpResponse.json({ path: "todo.txt" }, { status: 201 }));
    renderNido(nest);
    // Beside the search box it shows only the plus.
    expect(await screen.findByRole("button", { name: "New" })).toHaveTextContent("");
    await chooseNew("File");
    const field = await screen.findByRole("textbox", { name: "Name" });
    fireEvent.change(field, { target: { value: "todo.txt" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() =>
      expect(bodies).toEqual([
        { kind: "file", folder: ".", folderSeen: "demo.0", name: "todo.txt" },
      ]),
    );
  });

  it("makes a folder when a File's name ends in /", async () => {
    const bodies = answerCreates(() => HttpResponse.json({ path: "drafts" }, { status: 201 }));
    renderNido(nest);
    await chooseNew("File");
    const field = await screen.findByRole("textbox", { name: "Name" });
    fireEvent.change(field, { target: { value: "drafts/" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(bodies).toEqual([{ kind: "folder", folder: ".", name: "drafts" }]));
  });

  it("floats New over the list on a phone, with the same choices", async () => {
    phoneWidth();
    const bodies = answerCreates(() => HttpResponse.json({ path: "todo.txt" }, { status: 201 }));
    renderNido(nest);
    const search = await filterBox("Search files");
    // Not beside the search box: over the list, under it.
    expect(within(search.closest("div") ?? document.body).queryByRole("button")).toBeNull();
    await chooseNew("File");
    const field = await screen.findByRole("textbox", { name: "Name" });
    fireEvent.change(field, { target: { value: "todo.txt" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() =>
      expect(bodies).toEqual([
        { kind: "file", folder: ".", folderSeen: "demo.0", name: "todo.txt" },
      ]),
    );
  });

  it("makes nothing when Escape closes the field with a name typed", async () => {
    const bodies = answerCreates(() => HttpResponse.json({ path: "drafts" }, { status: 201 }));
    renderNido(nest);
    const newButton = await screen.findByRole("button", { name: "New" });
    await chooseNew("Folder");
    const field = await screen.findByRole("textbox", { name: "Name" });
    fireEvent.change(field, { target: { value: "drafts" } });
    fireEvent.keyDown(field, { key: "Escape" });
    // Focus goes back to the button, which blurs the field as it closes.
    fireEvent.blur(field);
    expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull();
    await waitFor(() => expect(newButton).toHaveFocus());
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(bodies).toEqual([]);
  });

  it("keeps the field open with why when the name is refused, and Escape closes it", async () => {
    const bodies = answerCreates(() =>
      HttpResponse.json(
        {
          error: {
            code: "name-taken",
            message: "Unable to create `inbox`: the name is taken",
            existing: "folder",
          },
        },
        { status: 409 },
      ),
    );
    renderNido(nest);
    const newButton = await screen.findByRole("button", { name: "New" });
    await chooseNew("Folder");
    const field = await screen.findByRole("textbox", { name: "Name" });

    fireEvent.change(field, { target: { value: "a/b" } });
    fireEvent.keyDown(field, { key: "Enter" });
    // The field's own alert: the page may show others, such as a lost connection under load.
    const fieldBox = within(field.closest<HTMLElement>("[data-rename-field]") ?? document.body);
    expect(fieldBox.getByRole("alert")).toHaveTextContent("A name can't contain /.");
    expect(bodies).toEqual([]);

    fireEvent.change(field, { target: { value: "inbox" } });
    fireEvent.keyDown(field, { key: "Enter" });
    // Under load the refusal can take a while to come back.
    expect(await fieldBox.findByRole("alert", {}, { timeout: 5000 })).toHaveTextContent(
      "A folder with this name already exists in Personal.",
    );

    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull();
    await waitFor(() => expect(newButton).toHaveFocus());
  });
});

describe("the Pages header", () => {
  it("searches the whole Nest's Pages by name in place of the tree, and says when none match", async () => {
    renderNido(nest);
    await showPages();
    const search = await filterBox("Search pages");
    fireEvent.change(search, { target: { value: "notes" } });
    const results = await screen.findByRole("list", { name: "Search results" });
    // Both are Pages in closed folders, shown by their titles; the folder `notes` in a Project and
    // notes.txt aren't Pages.
    expect(
      within(results)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Notesareas", "Notesresources"]);
    expect(screen.queryByRole("navigation", { name: "Pages" })).toBeNull();

    server.use(
      http.get("/v1/nests/:nestId/items/search", () =>
        HttpResponse.json({ items: [], truncated: false }),
      ),
    );
    fireEvent.change(search, { target: { value: "no-such-page" } });
    expect(await screen.findByText("No matches")).toBeInTheDocument();

    fireEvent.keyDown(search, { key: "Escape" });
    expect(await screen.findByRole("navigation", { name: "Pages" })).toBeInTheDocument();
  });

  it("makes an Untitled Page at once in the shown item's folder and opens it", async () => {
    const bodies = answerCreates(() =>
      HttpResponse.json({ path: "inbox/Untitled" }, { status: 201 }),
    );
    const router = renderNido(nest);
    await showPages();
    // The main panel still shows the Nest root, so the new page belongs there.
    fireEvent.click(await screen.findByRole("button", { name: "New page" }));
    await waitFor(() =>
      expect(bodies).toEqual([expect.objectContaining({ kind: "page", folder: "." })]),
    );
    await waitFor(() => expect(router.state.location.search).toEqual({ path: "inbox/Untitled" }));

    // With a plain Markdown file open, the next goes beside it, in its folder.
    await act(() => router.navigate({ href: pageAddress("inbox/quick-note.md") }));
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "quick-note.md", selected: true })).toBeVisible(),
    );
    fireEvent.click(screen.getByRole("button", { name: "New page" }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]).toEqual({ kind: "page", folder: "inbox", folderSeen: "demo.0" });
  });

  it("makes the Page inside an open Page in folder form, Project or folder, else beside", async () => {
    const bodies = answerCreates(() => HttpResponse.json({ path: "Untitled" }, { status: 201 }));
    const router = renderNido(nest);
    await showPages();
    await screen.findByRole("navigation", { name: "Pages" });
    const notes = demoAnswers.byPath["resources/samples/notes.txt"];
    const inbox = demoAnswers.byPath["inbox"];
    const cases = [
      {
        href: pageAddress("resources/manual-page"),
        tab: "Manual Page",
        folder: "resources/manual-page",
      },
      {
        href: pageAddress("projects/general-project"),
        tab: "General Project",
        folder: "projects/general-project",
      },
      { href: `${nest}/d/inbox-${compactId(inbox?.id ?? "")}`, tab: "inbox", folder: "inbox" },
      {
        href: `${nest}/f/notes-txt-${compactId(notes?.id ?? "")}`,
        tab: "notes.txt",
        folder: "resources/samples",
      },
    ];
    for (const [index, { href, tab, folder }] of cases.entries()) {
      // Opened as a link would, with the Pages list still shown.
      await act(() => router.navigate({ href }));
      await waitFor(() =>
        expect(screen.getByRole("tab", { name: tab, selected: true })).toBeInTheDocument(),
      );
      fireEvent.click(screen.getByRole("button", { name: "New page" }));
      await waitFor(() => expect(bodies).toHaveLength(index + 1));
      expect(bodies[index]).toEqual({ kind: "page", folder, folderSeen: "demo.0" });
    }
  });

  it("floats New page over the list on a phone", async () => {
    phoneWidth();
    const bodies = answerCreates(() => HttpResponse.json({ path: "Untitled" }, { status: 201 }));
    renderNido(nest);
    await showPages();
    const search = await filterBox("Search pages");
    expect(within(search.closest("div") ?? document.body).queryByRole("button")).toBeNull();
    const pill = await screen.findByRole("button", { name: "New page" });
    expect(pill).toHaveTextContent("New page");
    fireEvent.click(pill);
    await waitFor(() =>
      expect(bodies).toEqual([expect.objectContaining({ kind: "page", folder: "." })]),
    );
  });

  it("shows why in a toast when the Page can't be made", async () => {
    answerCreates(() =>
      HttpResponse.json(
        {
          error: {
            code: "folder-not-found",
            message: "Unable to create: the folder `gone` doesn't exist",
          },
        },
        { status: 400 },
      ),
    );
    renderNido(nest);
    await showPages();
    fireEvent.click(await screen.findByRole("button", { name: "New page" }));
    expect(await screen.findByText(/The folder/)).toHaveTextContent(
      "The folder gone doesn't exist.",
    );
  });
});
