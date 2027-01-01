import { compactId } from "@nido/core/addresses";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { demoAnswers } from "@/demo/demo-answers";
import { stubElementSize } from "@/test/element-size";
import { server } from "@/test/msw-server";
import { renderNido } from "@/test/render-nido";

const nest = `/n/Personal-${compactId(demoAnswers.nest.id)}`;
const NEW_GROUP = ["New page", "New collection", "New folder", "New file", "New project"];

/** The demo item at `path`'s address, under `kind`'s letter. */
const address = (path: string, letter: "d" | "f" | "p") => {
  const item = demoAnswers.byPath[path];
  return `${nest}/${letter}/${item?.name.replace(/\W+/g, "-")}-${compactId(item?.id ?? "")}`;
};

/** Answers each create request with `path` and keeps the bodies sent. */
function answerCreates(path: string): unknown[] {
  const bodies: unknown[] = [];
  server.use(
    http.post("/v1/nests/:nestId/items/create", async ({ request }) => {
      bodies.push(await request.json());
      return HttpResponse.json({ path }, { status: 201 });
    }),
  );
  return bodies;
}

/** `menu`'s rows in order, a separator as "—". */
const rowsOf = (menu: HTMLElement) =>
  [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((row) =>
    row.getAttribute("role") === "separator" ? "—" : row.textContent,
  );

/** The row button `name` in the sidebar list `list`. */
const listRow = async (name: string, list = "Explorer") =>
  within(await screen.findByRole("navigation", { name: list })).findByRole("button", { name });

/** Right-clicks `target` and gives the menu that opens. */
async function rightClick(target: HTMLElement) {
  fireEvent.contextMenu(target, { clientX: 10, clientY: 10 });
  return screen.findByRole("menu");
}

/** Closes the open menu and waits until it has gone. */
async function closeMenu() {
  fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
}

beforeEach(() => {
  stubElementSize();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("the New group in the menus", () => {
  it("comes after Open in new tab in a folder's, a Page's and a Project's right-click menu", async () => {
    renderNido(nest);
    for (const name of ["inbox", "projects"]) {
      const rows = rowsOf(await rightClick(await listRow(name)));
      expect(rows.slice(0, 11)).toEqual([
        "Select",
        "—",
        "Open in new tab",
        "Open in…",
        "—",
        ...NEW_GROUP,
        "—",
      ]);
      expect(rows[11]).toBe("Favorite");
      await closeMenu();
    }
    fireEvent.click(await listRow("projects contents"));
    for (const name of ["general-project", "resources"]) {
      if (name === "resources") fireEvent.click(await listRow("resources contents"));
      const rows = rowsOf(await rightClick(await listRow(name)));
      expect(rows.slice(0, 11)).toEqual([
        "Select",
        "—",
        "Open in new tab",
        "Open in…",
        "—",
        ...NEW_GROUP,
        "—",
      ]);
      await closeMenu();
    }
    // A Page in folder form.
    const rows = rowsOf(await rightClick(await listRow("notes")));
    expect(rows.slice(0, 11)).toEqual([
      "Select",
      "—",
      "Open in new tab",
      "Open in…",
      "—",
      ...NEW_GROUP,
      "—",
    ]);
  });

  it("comes after Open in new tab in a row's long-press menu on a touch screen", async () => {
    renderNido(nest);
    const inbox = await listRow("inbox");
    inbox.dispatchEvent(new PointerEvent("pointerdown", { pointerType: "touch", bubbles: true }));
    const menu = await screen.findByRole("menu", {}, { timeout: 3000 });
    expect(rowsOf(menu).slice(0, 11)).toEqual([
      "Select",
      "—",
      "Open in new tab",
      "Open in…",
      "—",
      ...NEW_GROUP,
      "—",
    ]);
  });

  it("is left out of a file's and a plain Markdown file's menus", async () => {
    renderNido(nest);
    fireEvent.click(await listRow("inbox contents"));
    for (const name of ["notes.log", "quick-note.md"]) {
      const rows = rowsOf(await rightClick(await listRow(name)));
      expect(rows.slice(0, 6)).toEqual([
        "Select",
        "—",
        "Open in new tab",
        "Open in…",
        "—",
        "Favorite",
      ]);
      for (const label of NEW_GROUP) expect(rows).not.toContain(label);
      await closeMenu();
    }
  });

  it("heads More actions on the Page bar, before the rows it always had", async () => {
    renderNido(address("inbox", "d"));
    fireEvent.click(await screen.findByRole("button", { name: "More actions" }));
    const rows = rowsOf(await screen.findByRole("menu"));
    // The bar is wide enough for Favorite, Share and Copy link, so the menu leaves them out.
    expect(rows.slice(0, 10)).toEqual([
      ...NEW_GROUP,
      "—",
      "Copy path",
      "Copy full path",
      "—",
      "Rename",
    ]);
    expect(rows).not.toContain("Favorite");
  });

  it("heads More actions on a card in Contents, before the bar's actions", async () => {
    renderNido(address("projects", "d"));
    fireEvent.click(
      await screen.findByRole("button", { name: "More actions for general-project" }),
    );
    expect(rowsOf(await screen.findByRole("menu")).slice(0, 11)).toEqual([
      "Select",
      "—",
      ...NEW_GROUP,
      "—",
      "Favorite",
      "Share",
      "Copy link",
    ]);
  });

  it("is left out of More actions on a file", async () => {
    renderNido(address("resources/samples/notes.txt", "f"));
    fireEvent.click(await screen.findByRole("button", { name: "More actions" }));
    const rows = rowsOf(await screen.findByRole("menu"));
    for (const label of NEW_GROUP) expect(rows).not.toContain(label);
  });

  it("comes before the uploads in the right-click menu of empty space", async () => {
    renderNido(address("inbox", "d"));
    // The empty space around Contents' +, at the bottom of the folder shown.
    const space = (await screen.findByRole("button", { name: "Add" })).parentElement!;
    expect(rowsOf(await rightClick(space))).toEqual([
      ...NEW_GROUP,
      "—",
      "Upload files",
      "Upload folder",
      "—",
    ]);
    await closeMenu();
    expect(
      rowsOf(await rightClick(await screen.findByRole("navigation", { name: "Explorer" }))),
    ).toEqual([...NEW_GROUP, "—", "Upload files", "Upload folder", "—"]);
  });
});

describe("what the New rows make", () => {
  it("makes a Page at once inside a row's folder, and opens it", async () => {
    const bodies = answerCreates("inbox/Untitled");
    const router = renderNido(nest);
    await rightClick(await listRow("inbox"));
    fireEvent.click(screen.getByRole("menuitem", { name: "New page" }));
    await waitFor(() =>
      expect(bodies).toEqual([{ kind: "page", folder: "inbox", folderSeen: "demo.0" }]),
    );
    await waitFor(() => expect(router.state.location.search).toEqual({ path: "inbox/Untitled" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("makes a Collection at once inside a row's folder, and opens it", async () => {
    const bodies = answerCreates("inbox/Untitled");
    const router = renderNido(nest);
    await rightClick(await listRow("inbox"));
    fireEvent.click(screen.getByRole("menuitem", { name: "New collection" }));
    await waitFor(() =>
      expect(bodies).toEqual([{ kind: "collection", folder: "inbox", folderSeen: "demo.0" }]),
    );
    await waitFor(() => expect(router.state.location.search).toEqual({ path: "inbox/Untitled" }));
  });

  it("names a folder in the Explorer's field, inside the row it was chosen on", async () => {
    const bodies = answerCreates("inbox/photos");
    renderNido(nest);
    const explorer = await screen.findByRole("navigation", { name: "Explorer" });
    await rightClick(await listRow("inbox"));
    fireEvent.click(screen.getByRole("menuitem", { name: "New folder" }));
    const field = await within(explorer).findByRole("textbox", { name: "Name" });
    await waitFor(() => expect(field).toHaveFocus());
    expect(screen.queryByRole("dialog")).toBeNull();
    // Its row comes right after inbox's, one level in.
    const rows = within(explorer).getAllByRole("listitem");
    const inboxRow = rows.findIndex((row) => within(row).queryByRole("button", { name: "inbox" }));
    expect(rows[inboxRow + 1]).toContainElement(field);
    expect(rows[inboxRow + 1]).toHaveAttribute("aria-level", "2");

    fireEvent.change(field, { target: { value: "photos" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() =>
      expect(bodies).toEqual([
        { kind: "folder", folder: "inbox", folderSeen: "demo.0", name: "photos" },
      ]),
    );
  });

  it("gives focus back to the row when the Explorer's field is closed with Escape", async () => {
    const bodies = answerCreates("unused");
    renderNido(nest);
    const explorer = await screen.findByRole("navigation", { name: "Explorer" });
    const row = await listRow("inbox");
    await rightClick(row);
    fireEvent.click(screen.getByRole("menuitem", { name: "New file" }));
    const field = await within(explorer).findByRole("textbox", { name: "Name" });
    await waitFor(() => expect(field).toHaveFocus());
    fireEvent.keyDown(field, { key: "Escape" });
    await waitFor(() => expect(within(explorer).queryByRole("textbox")).toBeNull());
    await waitFor(() => expect(row).toHaveFocus());
    expect(bodies).toEqual([]);
  });

  it("gives focus back to Contents' + when the dialog from its empty space is cancelled", async () => {
    const bodies = answerCreates("unused");
    renderNido(address("inbox", "d"));
    const add = await screen.findByRole("button", { name: "Add" });
    await rightClick(add.parentElement!);
    fireEvent.click(screen.getByRole("menuitem", { name: "New folder" }));
    const dialog = await screen.findByRole("dialog", { name: "New folder" });
    fireEvent.keyDown(within(dialog).getByRole("textbox", { name: "Name" }), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(add).toHaveFocus());
    expect(bodies).toEqual([]);
  });

  it("asks a file's name in the dialog from a card in Contents", async () => {
    const bodies = answerCreates("projects/general-project/plan.txt");
    renderNido(address("projects", "d"));
    const more = await screen.findByRole("button", { name: "More actions for general-project" });
    fireEvent.click(more);
    fireEvent.click(await screen.findByRole("menuitem", { name: "New file" }));
    const dialog = await screen.findByRole("dialog", { name: "New file" });
    const field = within(dialog).getByRole("textbox", { name: "Name" });
    await waitFor(() => expect(field).toHaveFocus());
    fireEvent.change(field, { target: { value: "plan.txt" } });
    fireEvent.submit(field.closest("form")!);
    await waitFor(() =>
      expect(bodies).toEqual([
        {
          kind: "file",
          folder: "projects/general-project",
          folderSeen: "demo.0",
          name: "plan.txt",
        },
      ]),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("gives focus back to the card's More actions when the dialog is cancelled", async () => {
    const bodies = answerCreates("unused");
    renderNido(address("projects", "d"));
    const more = await screen.findByRole("button", { name: "More actions for general-project" });
    fireEvent.click(more);
    fireEvent.click(await screen.findByRole("menuitem", { name: "New folder" }));
    const dialog = await screen.findByRole("dialog", { name: "New folder" });
    fireEvent.keyDown(within(dialog).getByRole("textbox", { name: "Name" }), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(more).toHaveFocus());
    expect(bodies).toEqual([]);
  });

  it("asks a folder's name in the dialog from a Pages sidebar row", async () => {
    const bodies = answerCreates("areas/health/visits");
    renderNido(nest);
    fireEvent.click(
      within(await screen.findByRole("tablist", { name: "Left panel views" })).getByRole("tab", {
        name: "Pages",
      }),
    );
    fireEvent.click(await listRow("areas contents", "Pages"));
    await rightClick(await listRow("Health", "Pages"));
    fireEvent.click(screen.getByRole("menuitem", { name: "New folder" }));
    const dialog = await screen.findByRole("dialog", { name: "New folder" });
    const field = within(dialog).getByRole("textbox", { name: "Name" });
    fireEvent.change(field, { target: { value: "visits" } });
    fireEvent.submit(field.closest("form")!);
    await waitFor(() =>
      expect(bodies).toEqual([
        { kind: "folder", folder: "areas/health", folderSeen: "demo.0", name: "visits" },
      ]),
    );
  });
});

/** The New project dialog that opened, and the Location it starts at. */
async function projectDialog(location: string) {
  const dialog = await screen.findByRole("dialog", { name: "New project" });
  expect(within(dialog).getByRole("button", { name: "Choose folder" })).toHaveAccessibleDescription(
    `Location ${location}`,
  );
  return dialog;
}

/** Cancels the open New project dialog with Escape and waits until it has gone. */
async function cancelDialog(dialog: HTMLElement) {
  fireEvent.keyDown(within(dialog).getByRole("textbox", { name: "Name" }), { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
}

describe("New project in the New menus", () => {
  it("opens the dialog at a row's folder or Page from its right-click menu, and makes it there", async () => {
    const bodies = answerCreates("inbox/Kitchen");
    renderNido(nest);
    // A Page in folder form.
    fireEvent.click(await listRow("resources contents"));
    await rightClick(await listRow("notes"));
    fireEvent.click(screen.getByRole("menuitem", { name: "New project" }));
    await cancelDialog(await projectDialog("resources/notes"));

    await rightClick(await listRow("inbox"));
    fireEvent.click(screen.getByRole("menuitem", { name: "New project" }));
    const dialog = await projectDialog("inbox");
    const field = within(dialog).getByRole("textbox", { name: "Name" });
    await waitFor(() => expect(field).toHaveFocus());
    fireEvent.change(field, { target: { value: "Kitchen" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    await waitFor(() =>
      expect(bodies).toEqual([
        {
          kind: "project",
          folder: "inbox",
          folderSeen: "demo.0",
          name: "Kitchen",
          template: "general",
        },
      ]),
    );
  });

  it("opens the dialog at a card's Project from its More actions, and gives focus back", async () => {
    renderNido(address("projects", "d"));
    const more = await screen.findByRole(
      "button",
      { name: "More actions for general-project" },
      { timeout: 10000 },
    );
    fireEvent.click(more);
    fireEvent.click(await screen.findByRole("menuitem", { name: "New project" }));
    await cancelDialog(await projectDialog("projects/general-project"));
    await waitFor(() => expect(more).toHaveFocus());
  });

  it("opens the dialog at the folder shown from Contents' + and its empty space", async () => {
    renderNido(address("inbox", "d"));
    const add = await screen.findByRole("button", { name: "Add" });
    fireEvent.click(add);
    fireEvent.click(await screen.findByRole("menuitem", { name: "New project" }));
    await cancelDialog(await projectDialog("inbox"));
    await waitFor(() => expect(add).toHaveFocus());

    await rightClick(add.parentElement!);
    fireEvent.click(screen.getByRole("menuitem", { name: "New project" }));
    await cancelDialog(await projectDialog("inbox"));
  });

  it("opens the dialog at the Nest's top from the Explorer's empty space", async () => {
    renderNido(nest);
    await rightClick(await screen.findByRole("navigation", { name: "Explorer" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "New project" }));
    await cancelDialog(await projectDialog(demoAnswers.nest.displayName));
  });

  it("is left out of More actions on a plain Markdown file", async () => {
    renderNido(address("inbox/quick-note.md", "f"));
    fireEvent.click(await screen.findByRole("button", { name: "More actions" }));
    expect(rowsOf(await screen.findByRole("menu"))).not.toContain("New project");
  });
});

describe("the Explorer's New", () => {
  /** Opens the Explorer's New and gives its menu. */
  async function openNew() {
    fireEvent.click(await screen.findByRole("button", { name: "New" }));
    return screen.findByRole("menu", { name: "New" });
  }

  it("offers Page, Collection, Folder, File and Project", async () => {
    renderNido(nest);
    expect(rowsOf(await openNew())).toEqual(["Page", "Collection", "Folder", "File", "Project"]);
  });

  it("makes a Page at once in the folder New puts items in, and opens it", async () => {
    const bodies = answerCreates("inbox/Untitled");
    const router = renderNido(address("inbox", "d"));
    fireEvent.click(within(await openNew()).getByRole("menuitem", { name: "Page" }));
    await waitFor(() =>
      expect(bodies).toEqual([{ kind: "page", folder: "inbox", folderSeen: "demo.0" }]),
    );
    await waitFor(() => expect(router.state.location.search).toEqual({ path: "inbox/Untitled" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("makes a Collection at once there too, and opens it", async () => {
    const bodies = answerCreates("inbox/Untitled");
    const router = renderNido(address("inbox", "d"));
    fireEvent.click(within(await openNew()).getByRole("menuitem", { name: "Collection" }));
    await waitFor(() =>
      expect(bodies).toEqual([{ kind: "collection", folder: "inbox", folderSeen: "demo.0" }]),
    );
    await waitFor(() => expect(router.state.location.search).toEqual({ path: "inbox/Untitled" }));
  });

  it("opens the New project dialog there, and gives focus back to New", async () => {
    renderNido(address("inbox", "d"));
    const newButton = await screen.findByRole("button", { name: "New" });
    fireEvent.click(within(await openNew()).getByRole("menuitem", { name: "Project" }));
    const dialog = await projectDialog("inbox");
    await waitFor(() =>
      expect(within(dialog).getByRole("textbox", { name: "Name" })).toHaveFocus(),
    );
    await cancelDialog(dialog);
    await waitFor(() => expect(newButton).toHaveFocus());
  });

  it("names what it makes, and where, in its tooltip", async () => {
    renderNido(address("inbox", "d"));
    const newButton = await screen.findByRole("button", { name: "New" });
    act(() => newButton.focus());
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "New page, collection, folder, file, or project in “inbox”",
    );
  });
});
