import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ItemSummary } from "@nido/core/content-contract";
import { demoItem } from "../../../.storybook/demo-items";
import { storyWorkspace } from "../../../.storybook/story-router";
import { http, HttpResponse } from "msw";
import { toast } from "@nido/ui";
import { DataSourceProvider } from "@/api/data-source";
import { readNow } from "@/test/move-labels";
import { server } from "@/test/msw-server";
import { ItemContextMenu } from "./ItemContextMenu";
import { MoveActionsContext } from "./move/move-actions";
import { SidebarEntry } from "./SidebarEntry";
import { UploadsContext } from "./upload/UploadProvider";
import { WorkspaceContext } from "./workspace-context";

function renderMenu(onOpenInNewTab = vi.fn()) {
  render(
    <ItemContextMenu label="Actions for notes" onOpenInNewTab={onOpenInNewTab}>
      <button type="button">notes</button>
    </ItemContextMenu>,
  );
  return { item: screen.getByRole("button", { name: "notes" }), onOpenInNewTab };
}

describe("ItemContextMenu", () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, "clipboard");
  });

  it("opens at the pointer and opens the item in a new tab", async () => {
    const { item, onOpenInNewTab } = renderMenu();
    fireEvent.contextMenu(item, { clientX: 120, clientY: 80 });
    // Where it opens is checked in its stories, in a browser.
    expect(await screen.findByRole("menu", { name: "Actions for notes" })).toBeDefined();
    fireEvent.click(screen.getByRole("menuitem", { name: "Open in new tab" }));
    expect(onOpenInNewTab).toHaveBeenCalledOnce();
  });

  it("opens from the keyboard, which gives no pointer position", async () => {
    const { item } = renderMenu();
    item.getBoundingClientRect = () => DOMRect.fromRect({ x: 40, y: 30, width: 100, height: 24 });
    item.focus();
    // The Menu key and Shift+F10 reach the page as a right-click at (0, 0) in some browsers. It
    // opens under the item: see its stories, in a browser.
    fireEvent.contextMenu(item, { clientX: 0, clientY: 0 });
    expect(await screen.findByRole("menu")).toBeDefined();
  });

  it("gives focus back to the item when it closes", async () => {
    const { item } = renderMenu();
    item.focus();
    fireEvent.contextMenu(item, { clientX: 10, clientY: 10 });
    const menu = await screen.findByRole("menu");
    fireEvent.keyDown(menu, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(document.activeElement).toBe(item);
  });

  it("leaves focus alone when a click elsewhere closes it", async () => {
    const { item } = renderMenu();
    item.focus();
    fireEvent.contextMenu(item, { clientX: 10, clientY: 10 });
    await screen.findByRole("menu");
    fireEvent.pointerDown(document.body);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(document.activeElement).not.toBe(item);
  });

  it("offers Copy link only for an item with an address", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn(() => Promise.resolve()) },
    });
    const { item } = renderMenu();
    fireEvent.contextMenu(item, { clientX: 10, clientY: 10 });
    await screen.findByRole("menu");
    expect(screen.queryByRole("menuitem", { name: "Copy link" })).toBeNull();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    render(
      <ItemContextMenu label="Actions for notes" onOpenInNewTab={vi.fn()} link={() => "/n/notes"}>
        <a href="/n/notes">notes</a>
      </ItemContextMenu>,
    );
    fireEvent.contextMenu(screen.getByRole("link", { name: "notes" }), {
      clientX: 10,
      clientY: 10,
    });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Copy link" }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      new URL("/n/notes", location.href).href,
    );
  });

  it("offers Rename and Move where items can be moved, but never for the Nest's top", async () => {
    const rename = vi.fn();
    const move = vi.fn();
    const notes = demoItem("resources/samples/notes.txt");
    const menu = (item: typeof notes) => (
      <MoveActionsContext value={{ rename, move, movedHere: () => false }}>
        <ItemContextMenu
          label="Actions for notes"
          onOpenInNewTab={vi.fn()}
          item={item}
          place="contents"
        >
          <button type="button">notes</button>
        </ItemContextMenu>
      </MoveActionsContext>
    );
    const view = render(menu(demoItem(".")));
    const item = screen.getByRole("button", { name: "notes" });
    fireEvent.contextMenu(item, { clientX: 10, clientY: 10 });
    // The Nest's top keeps the actions that still apply to it.
    const rows = [...(await screen.findByRole("menu")).querySelectorAll('[role="menuitem"]')];
    expect(rows.map((row) => row.textContent)).toEqual([
      "Open in new tab",
      "Favorite",
      "Share",
      "History",
    ]);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    view.rerender(menu(notes));
    fireEvent.contextMenu(item, { clientX: 10, clientY: 10 });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Rename" }));
    expect(rename).toHaveBeenCalledWith(notes, "contents", item);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    fireEvent.contextMenu(item, { clientX: 10, clientY: 10 });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Move" }));
    expect(move).toHaveBeenCalledWith(notes, item);
  });

  it("lists Open in new tab, then every action that applies, each with its icon", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn(() => Promise.resolve()) },
    });
    const notes = demoItem("resources/samples/notes.txt");
    render(
      <MoveActionsContext value={{ rename: vi.fn(), move: vi.fn(), movedHere: () => false }}>
        <ItemContextMenu
          label="Actions for notes"
          onOpenInNewTab={vi.fn()}
          link={() => "/n/notes"}
          item={notes}
          place="contents"
        >
          <a href="/n/notes">notes</a>
        </ItemContextMenu>
      </MoveActionsContext>,
    );
    fireEvent.contextMenu(screen.getByRole("link", { name: "notes" }), {
      clientX: 10,
      clientY: 10,
    });
    const menu = await screen.findByRole("menu");
    // In the groups More actions has, a separator as "—".
    const rows = [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((row) =>
      row.getAttribute("role") === "separator" ? "—" : row.textContent,
    );
    // No Download or View details outside a Nest.
    expect(rows).toEqual([
      "Open in new tab",
      "—",
      "Favorite",
      "Share",
      "Copy link",
      "—",
      "Rename",
      "Move",
      "—",
      "History",
    ]);
    const items = screen.getAllByRole("menuitem");
    for (const item of items) expect(item.querySelector("svg")).not.toBeNull();
  });

  it("gives Rename a sidebar entry's button to focus again", async () => {
    const rename = vi.fn();
    const move = vi.fn();
    const notes = demoItem("resources/samples/notes.txt");
    render(
      <MoveActionsContext value={{ rename, move, movedHere: () => false }}>
        <ItemContextMenu
          label="Actions for notes"
          onOpenInNewTab={vi.fn()}
          item={notes}
          place="explorer"
        >
          <SidebarEntry label="notes" />
        </ItemContextMenu>
      </MoveActionsContext>,
    );
    const entry = screen.getByRole("button", { name: "notes" });
    fireEvent.contextMenu(entry, { clientX: 10, clientY: 10 });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Rename" }));
    expect(rename).toHaveBeenCalledWith(notes, "explorer", entry);
  });

  it("gives Rename the button when a sidebar row is right-clicked outside it", async () => {
    const rename = vi.fn();
    const move = vi.fn();
    const notes = demoItem("resources/samples/notes.txt");
    render(
      <MoveActionsContext value={{ rename, move, movedHere: () => false }}>
        <ItemContextMenu
          label="Actions for notes"
          onOpenInNewTab={vi.fn()}
          item={notes}
          place="explorer"
        >
          <SidebarEntry label="notes" />
        </ItemContextMenu>
      </MoveActionsContext>,
    );
    const entry = screen.getByRole("button", { name: "notes" });
    fireEvent.contextMenu(entry.closest("[data-clickable]")!, { clientX: 10, clientY: 10 });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Rename" }));
    expect(rename).toHaveBeenCalledWith(notes, "explorer", entry);
  });

  it("leaves Rename and Move out where items can't be moved", async () => {
    render(
      <ItemContextMenu
        label="Actions for notes"
        onOpenInNewTab={vi.fn()}
        item={demoItem("resources/samples/notes.txt")}
      >
        <button type="button">notes</button>
      </ItemContextMenu>,
    );
    fireEvent.contextMenu(screen.getByRole("button", { name: "notes" }), {
      clientX: 10,
      clientY: 10,
    });
    await screen.findByRole("menu");
    expect(screen.queryByRole("menuitem", { name: "Rename" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Move" })).toBeNull();
  });

  describe("in a Nest", () => {
    const pickFiles = vi.fn();
    const pickFolder = vi.fn();

    /** Opens `item`'s menu in the demo Nest, where uploads are on unless `moves` is false. */
    async function openFor(item: ItemSummary, { moves = true } = {}) {
      render(
        <DataSourceProvider liveChanges={false} sealedHtml={false} moves={moves}>
          <WorkspaceContext value={storyWorkspace}>
            <UploadsContext value={moves ? { pickFiles, pickFolder, drop: vi.fn() } : null}>
              <ItemContextMenu label={`Actions for ${item.name}`} item={item}>
                <button type="button">{item.name}</button>
              </ItemContextMenu>
            </UploadsContext>
          </WorkspaceContext>
        </DataSourceProvider>,
      );
      fireEvent.contextMenu(screen.getByRole("button", { name: item.name }), {
        clientX: 10,
        clientY: 10,
      });
      return screen.findByRole("menu");
    }

    const downloadLink = () =>
      screen.queryByRole("menuitem", { name: "Download" })?.getAttribute("href") ?? null;

    it("downloads a file as it is, a Page file included", async () => {
      await openFor(demoItem("inbox/quick-note.md"));
      expect(downloadLink()).toMatch(/\/raw\?path=inbox%2Fquick-note\.md&download=1$/);
      expect(screen.queryByRole("menuitem", { name: "Upload files" })).toBeNull();
    });

    it("sends the row's reading with the download", async () => {
      await openFor(readNow(demoItem("inbox/quick-note.md")));
      expect(downloadLink()).toMatch(/\/raw\?path=inbox%2Fquick-note\.md&download=1&seen=demo\.0$/);
    });

    it("says why when the API refuses a download, and saves nothing", async () => {
      // Simulate a file that went to the trash after the list loaded.
      server.use(
        http.get("/v1/nests/:nestId/raw", () =>
          HttpResponse.json(
            {
              error: {
                code: "item-gone",
                message: "The original item is no longer here. Refresh the list.",
              },
            },
            { status: 409 },
          ),
        ),
      );
      const add = vi.spyOn(toast, "add");
      const saved = vi.spyOn(HTMLAnchorElement.prototype, "click");
      try {
        await openFor(readNow(demoItem("inbox/quick-note.md")));
        fireEvent.click(screen.getByRole("menuitem", { name: "Download" }));
        await waitFor(() => expect(add).toHaveBeenCalledTimes(1));
        render(<>{add.mock.calls[0]?.[0].title}</>);
        expect(
          screen.getByText("The original item is no longer here. Refresh the list."),
        ).toBeInTheDocument();
        expect(saved).not.toHaveBeenCalled();
      } finally {
        add.mockRestore();
        saved.mockRestore();
      }
    });

    it("downloads anything that holds items as a zip", async () => {
      for (const path of ["resources", "resources/notes", "projects/general-project", "."]) {
        await openFor(demoItem(path));
        expect(downloadLink()).toMatch(
          new RegExp(`/archive\\?path=${encodeURIComponent(path).replace(".", "\\.")}$`),
        );
        cleanup();
      }
    });

    it("offers Upload files and Upload folder after Download, into that folder", async () => {
      const samples = demoItem("resources/samples");
      const menu = await openFor(samples);
      const rows = [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((row) =>
        row.getAttribute("role") === "separator" ? "—" : row.textContent,
      );
      expect(rows).toEqual([
        "Favorite",
        "Share",
        "Copy path",
        "Copy full path",
        "—",
        "Download",
        "Upload files",
        "Upload folder",
        "—",
        "History",
        "View details",
      ]);
      fireEvent.click(screen.getByRole("menuitem", { name: "Upload folder" }));
      expect(pickFolder).toHaveBeenCalledWith(samples);
    });

    it("copies the path inside the Nest and the full path on disk, after Copy link", async () => {
      const writeText = vi.fn(() => Promise.resolve());
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
      const note = demoItem("inbox/quick-note.md");
      render(
        <WorkspaceContext value={storyWorkspace}>
          <ItemContextMenu label="Actions for quick-note.md" item={note} link={() => "/n/note"}>
            <button type="button">quick-note.md</button>
          </ItemContextMenu>
        </WorkspaceContext>,
      );
      const open = () => {
        fireEvent.contextMenu(screen.getByRole("button", { name: "quick-note.md" }), {
          clientX: 10,
          clientY: 10,
        });
        return screen.findByRole("menu");
      };
      const rows = [...(await open()).querySelectorAll('[role="menuitem"]')].map(
        (row) => row.textContent,
      );
      expect(rows.slice(0, 5)).toEqual([
        "Favorite",
        "Share",
        "Copy link",
        "Copy path",
        "Copy full path",
      ]);
      fireEvent.click(screen.getByRole("menuitem", { name: "Copy path" }));
      expect(writeText).toHaveBeenLastCalledWith("inbox/quick-note.md");
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      await open();
      fireEvent.click(screen.getByRole("menuitem", { name: "Copy full path" }));
      expect(writeText).toHaveBeenLastCalledWith(
        `${storyWorkspace.nest.rootPath}/inbox/quick-note.md`,
      );
    });

    it("offers only Copy full path for the Nest's top, which copies the Nest's folder", async () => {
      const writeText = vi.fn(() => Promise.resolve());
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
      await openFor(demoItem("."));
      expect(screen.queryByRole("menuitem", { name: "Copy path" })).toBeNull();
      fireEvent.click(screen.getByRole("menuitem", { name: "Copy full path" }));
      expect(writeText).toHaveBeenLastCalledWith(storyWorkspace.nest.rootPath);
    });

    describe("with no clipboard, as on an address that isn't secure", () => {
      // The clipboard is a getter on Navigator's prototype.
      const prototype: object = Object.getPrototypeOf(navigator);
      const clipboard = Object.getOwnPropertyDescriptor(prototype, "clipboard");
      beforeEach(() => {
        Reflect.deleteProperty(prototype, "clipboard");
      });
      afterEach(() => {
        if (clipboard) Object.defineProperty(prototype, "clipboard", clipboard);
      });

      it("leaves out Copy path and Copy full path", async () => {
        expect("clipboard" in navigator).toBe(false);
        await openFor(demoItem("inbox/quick-note.md"));
        expect(screen.queryByRole("menuitem", { name: "Copy path" })).toBeNull();
        expect(screen.queryByRole("menuitem", { name: "Copy full path" })).toBeNull();
      });
    });

    it("leaves out folder zips and Upload where the API can't change files", async () => {
      await openFor(demoItem("resources"), { moves: false });
      expect(downloadLink()).toBeNull();
      expect(screen.queryByRole("menuitem", { name: "Upload files" })).toBeNull();
    });

    it("gives a link to a folder neither", async () => {
      await openFor(demoItem("resources/syntax-tour-link"));
      expect(downloadLink()).toBeNull();
      expect(screen.queryByRole("menuitem", { name: "Upload files" })).toBeNull();
    });
  });
});
