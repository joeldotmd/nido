import { compactId } from "@nido/core/addresses";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seenPath } from "@/api/readings";
import { demoAnswers } from "@/demo/demo-answers";
import { stubElementSize } from "@/test/element-size";
import { server } from "@/test/msw-server";
import { firstPage, firstPageTest, renderNido } from "@/test/render-nido";
import { demoItem } from "../../../../.storybook/demo-items";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";
import type { SettingsStreamState } from "@/settings/settings-stream";
import { resetShowHiddenForTests } from "../use-show-hidden";
import type { ItemDrop, MoveDropped } from "./use-move-dropped";

/** Capture each drop and let the test simulate a successful move to a new path. */
const drops: { drop: ItemDrop; land(...paths: string[]): void }[] = [];
vi.mock("./use-move-dropped", () => ({
  useMoveDropped: (): MoveDropped => (drop, land) =>
    drops.push({ drop, land: (...paths) => land(paths) }),
}));

const nest = `/n/Personal-${compactId(demoAnswers.nest.id)}`;

const settings = (
  dragAndDrop: boolean,
  views = DEFAULT_SETTING_VALUES["layout.views"],
): SettingsStreamState => ({
  connection: "live",
  ready: true,
  snapshot: {
    status: "ok",
    revision: null,
    client: null,
    values: {
      ...DEFAULT_SETTING_VALUES,
      "files.dragAndDrop": dragAndDrop,
      "layout.views": views,
    },
    sources: DEFAULT_SETTING_SOURCES,
    issues: [],
  },
});

const explorer = () => screen.getByRole("navigation", { name: "Explorer" });
const row = (name: string) => within(explorer()).getByRole("button", { name });
const rowBox = (name: string) => row(name).closest<HTMLElement>("[data-row-index]")!;
const lit = () => document.querySelector(".nido-drop-target");
const label = () => document.querySelector("[data-drag-label]");

/** Supply the element under the pointer because happy-dom doesn’t calculate layout. */
let under: Element | null = null;
const mouse = { pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, buttons: 1 };

function press(element: Element, init: object = {}) {
  under = element;
  fireEvent.pointerDown(element, { ...mouse, clientX: 50, clientY: 300, ...init });
}

/** Move the simulated pointer 40px to the right and place it over `element`. */
let x = 50;
async function moveTo(element: Element, init: object = {}) {
  under = element;
  x += 40;
  await act(async () => {
    fireEvent.pointerMove(document.body, { ...mouse, clientX: x, clientY: 300, ...init });
    // Wait for dnd-kit to process the move on the next frame.
    await new Promise((resolve) => setTimeout(resolve, 40));
  });
}

async function letGo(init: object = {}) {
  await act(async () => {
    fireEvent.pointerUp(document.body, { ...mouse, buttons: 0, clientX: x, clientY: 300, ...init });
    await new Promise((resolve) => setTimeout(resolve, 40));
  });
}

async function openExplorer(state?: SettingsStreamState) {
  const app = renderNido(nest, state);
  const nav = await screen.findByRole("navigation", { name: "Explorer" }, firstPage);
  await within(nav).findByRole("button", { name: "inbox" }, firstPage);
  return app;
}

async function openFolder(name: string, inside: string) {
  fireEvent.click(within(explorer()).getByRole("button", { name: `${name} contents` }));
  await within(explorer()).findByRole("button", { name: inside });
}

describe("Sidebar dragging", () => {
  beforeEach(() => {
    stubElementSize();
    x = 50;
    drops.length = 0;
    localStorage.clear();
    resetShowHiddenForTests();
    document.elementFromPoint = () => under;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it(
    "highlights the destination and passes both list readings on drop",
    firstPageTest,
    async () => {
      await openExplorer();
      await openFolder("inbox", "quick-note.md");
      press(row("quick-note.md"));
      await moveTo(rowBox("quick-note.md"));
      // The source row fades and shows a blocked cursor when the pointer is over it.
      expect(label()?.textContent).toBe("quick-note.md");
      expect(rowBox("quick-note.md").classList).toContain("opacity-50");
      expect(lit()).toBeNull();
      expect(document.documentElement.dataset.itemDrag).toBe("refuses");
      await moveTo(rowBox("resources"));
      expect(lit()).not.toBeNull();
      expect(document.documentElement.dataset.itemDrag).toBe("takes");
      await letGo();
      expect(drops.map(({ drop }) => [drop.item.path, drop.folder.path, drop.list])).toEqual([
        ["inbox/quick-note.md", "resources", "explorer"],
      ]);
      expect(
        drops.map(({ drop }) => [seenPath(drop.item).seen, seenPath(drop.folder).seen]),
      ).toEqual([["demo.0", "demo.0"]]);
      expect(lit()).toBeNull();
      expect(label()).toBeNull();
      expect(document.documentElement.dataset.itemDrag).toBeUndefined();
      expect(rowBox("quick-note.md").classList).not.toContain("opacity-50");
    },
  );

  it(
    "fades the dragged folder and its descendants and rejects drops inside it",
    firstPageTest,
    async () => {
      await openExplorer();
      await openFolder("inbox", "quick-note.md");
      press(row("inbox"));
      await moveTo(rowBox("quick-note.md"));
      expect(rowBox("quick-note.md").classList).toContain("opacity-50");
      expect(rowBox("resources").classList).not.toContain("opacity-50");
      expect(lit()).toBeNull();
      await letGo();
      // The folder is already at the Nest root, so dropping it there would change nothing.
      press(row("inbox"));
      await moveTo(explorer());
      expect(lit()).toBeNull();
      await letGo();
      expect(drops).toEqual([]);
    },
  );

  it(
    "targets the Nest root below the rows and ignores drops outside the list",
    firstPageTest,
    async () => {
      await openExplorer();
      await openFolder("inbox", "quick-note.md");
      press(row("quick-note.md"));
      await moveTo(explorer());
      expect(explorer().classList).toContain("nido-drop-target");
      await letGo();
      expect(drops.map(({ drop }) => drop.folder.path)).toEqual(["."]);
      press(row("quick-note.md"));
      await moveTo(screen.getByRole("tablist", { name: "Open tabs" }));
      expect(lit()).toBeNull();
      await letGo();
      expect(drops).toHaveLength(1);
    },
  );

  it("drags selected rows together and an unselected row on its own", firstPageTest, async () => {
    await openExplorer();
    await openFolder("inbox", "quick-note.md");
    fireEvent.click(row("quick-note.md"), { ctrlKey: true });
    fireEvent.click(row("archive"), { ctrlKey: true });
    press(row("quick-note.md"));
    await moveTo(rowBox("resources"));
    expect(label()?.textContent).toBe("2 items");
    expect(rowBox("quick-note.md").classList).toContain("opacity-50");
    expect(rowBox("archive").classList).toContain("opacity-50");
    expect(rowBox("areas").classList).not.toContain("opacity-50");
    expect(lit()).not.toBeNull();
    // The selected folder “archive” can’t accept the group.
    await moveTo(rowBox("archive"));
    expect(lit()).toBeNull();
    // “quick-note.md” is already in “inbox”, but “archive” can still move there.
    await moveTo(rowBox("inbox"));
    expect(lit()).not.toBeNull();
    await letGo();

    // Dragging “areas” alone preserves the selection.
    press(row("areas"));
    await moveTo(rowBox("resources"));
    expect(label()?.textContent).toBe("areas");
    await letGo();
    expect(row("archive")).toHaveAccessibleDescription("Selected");
    expect(drops.map(({ drop }) => [drop.item.path, drop.items.map(({ path }) => path)])).toEqual([
      ["inbox/quick-note.md", ["archive", "inbox/quick-note.md"]],
      ["areas", ["areas"]],
    ]);
    act(() => drops[0]!.land("resources/quick-note.md", "resources/samples"));
    await waitFor(() => expect(row("samples").closest(".nido-just-uploaded")).not.toBeNull());

    // The label counts “inbox” and “archive”. The selected file “quick-note.md” moves with “inbox”,
    // so it doesn’t count separately.
    fireEvent.click(row("inbox"), { ctrlKey: true });
    press(row("quick-note.md"));
    await moveTo(rowBox("resources"));
    expect(label()?.textContent).toBe("2 items");
    expect(rowBox("quick-note.md").classList).toContain("opacity-50");
    await letGo();
  });

  it("moves an item with a pen without scrolling the list", firstPageTest, async () => {
    await openExplorer();
    const pen = { pointerType: "pen" };
    const swipe = () => fireEvent.touchMove(row("inbox"));
    // A finger can still scroll. `fireEvent` returns `false` when a handler cancels the event.
    fireEvent.pointerOver(row("inbox"), { pointerType: "touch" });
    press(row("inbox"), { pointerType: "touch" });
    expect(explorer().style.touchAction).toBe("");
    expect(swipe()).toBe(true);
    fireEvent.pointerUp(row("inbox"), { pointerType: "touch" });

    fireEvent.pointerOver(row("inbox"), pen);
    expect(explorer().style.touchAction).toBe("none");
    press(row("inbox"), pen);
    expect(swipe()).toBe(false);
    fireEvent.pointerMove(row("inbox"), { ...mouse, ...pen, clientX: 52, clientY: 300 });
    await moveTo(rowBox("resources"), pen);
    expect(lit()).not.toBeNull();
    await letGo(pen);
    expect(drops.map(({ drop }) => [drop.item.path, drop.folder.path])).toEqual([
      ["inbox", "resources"],
    ]);
    fireEvent.pointerLeave(explorer(), pen);
    expect(explorer().style.touchAction).toBe("");
  });

  it("ignores pen movement after a long press opens the row’s menu", firstPageTest, async () => {
    await openExplorer();
    const [inbox, resources] = [row("inbox"), rowBox("resources")];
    press(inbox, { pointerType: "pen" });
    await screen.findByRole("menu", undefined, { timeout: 5000 });
    await moveTo(resources, { pointerType: "pen" });
    expect(label()).toBeNull();
    await letGo({ pointerType: "pen" });
    expect(drops).toEqual([]);
  });

  it(
    "closes the menu and starts dragging when the finger moves more than 10px after a long press",
    firstPageTest,
    async () => {
      await openExplorer();
      const touch = { pointerType: "touch" };
      // An open menu hides the list from queries by role, so find its rows first.
      const [inbox, resources] = [row("inbox"), rowBox("resources")];
      const swipe = () => fireEvent.touchMove(inbox);
      press(inbox, touch);
      expect(swipe()).toBe(true);
      const menu = await screen.findByRole("menu", undefined, { timeout: 5000 });
      // Once the menu opens, small movements should neither scroll the list nor start a drag.
      expect(swipe()).toBe(false);
      fireEvent.pointerMove(inbox, { ...mouse, ...touch, clientX: 56, clientY: 300 });
      expect(label()).toBeNull();
      expect(menu).toBeVisible();

      await moveTo(resources, touch);
      await moveTo(resources, touch);
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      expect(label()?.textContent).toBe("inbox");
      expect(lit()).not.toBeNull();
      await letGo(touch);
      expect(drops.map(({ drop }) => [drop.item.path, drop.folder.path])).toEqual([
        ["inbox", "resources"],
      ]);
      expect(swipe()).toBe(true);
    },
  );

  it(
    "keeps the menu open when the user lifts their finger without dragging",
    firstPageTest,
    async () => {
      await openExplorer();
      press(row("inbox"), { pointerType: "touch" });
      await screen.findByRole("menu", undefined, { timeout: 5000 });
      await letGo({ pointerType: "touch" });
      expect(screen.getByRole("menu")).toBeVisible();
      expect(label()).toBeNull();
      expect(drops).toEqual([]);
    },
  );

  it(
    "keeps the Explorer menu open without dragging when a long press starts on the indent",
    firstPageTest,
    async () => {
      await openExplorer();
      await openFolder("inbox", "quick-note.md");
      const [indent, resources] = [rowBox("quick-note.md"), rowBox("resources")];
      const touch = { pointerType: "touch" };
      press(indent, touch);
      const menu = await screen.findByRole("menu", { name: "Explorer" }, { timeout: 5000 });
      await moveTo(resources, touch);
      await moveTo(resources, touch);
      expect(label()).toBeNull();
      expect(menu).toBeVisible();
      await letGo(touch);
      expect(drops).toEqual([]);
    },
  );

  describe("Copying with Alt", () => {
    const alt = (type: "keyDown" | "keyUp") => fireEvent[type](document.body, { key: "Alt" });
    const shape = () => document.documentElement.dataset.itemDrag;
    const dropped = () => drops.map(({ drop }) => [drop.item.path, drop.folder.path, drop.copy]);

    it(
      "switches between moving and copying when you press or release Alt without moving the pointer",
      firstPageTest,
      async () => {
        await openExplorer();
        await openFolder("inbox", "quick-note.md");
        press(row("quick-note.md"));
        await moveTo(rowBox("resources"));
        expect(shape()).toBe("takes");
        // `fireEvent` returns `false` when the drag handler prevents the browser’s default Alt
        // behavior.
        expect(alt("keyDown")).toBe(false);
        expect(shape()).toBe("copies");
        expect(lit()).not.toBeNull();
        expect(alt("keyUp")).toBe(false);
        expect(shape()).toBe("takes");
        alt("keyDown");
        await letGo({ altKey: true });
        expect(dropped()).toEqual([["inbox/quick-note.md", "resources", true]]);
        // Keep focus on the page when Alt is released after the drop. Let the browser handle the
        // next Alt press and release.
        expect(alt("keyUp")).toBe(false);
        expect(alt("keyDown")).toBe(true);
        expect(alt("keyUp")).toBe(true);
      },
    );

    it(
      "accepts the item’s own folder but not the item or a folder inside it",
      firstPageTest,
      async () => {
        await openExplorer();
        await openFolder("resources", "samples");
        press(row("samples"));
        await moveTo(rowBox("samples"), { altKey: true });
        expect(shape()).toBe("refuses");
        await moveTo(rowBox("resources"));
        expect(shape()).toBe("refuses");
        await moveTo(rowBox("resources"), { altKey: true });
        expect(shape()).toBe("copies");
        await letGo({ altKey: true });
        press(row("resources"));
        await moveTo(rowBox("samples"), { altKey: true });
        expect(shape()).toBe("refuses");
        await letGo({ altKey: true });
        expect(dropped()).toEqual([["resources/samples", "resources", true]]);
      },
    );

    it(
      "moves the item if you release Alt before dropping it in another folder",
      firstPageTest,
      async () => {
        await openExplorer();
        await openFolder("inbox", "quick-note.md");
        press(row("quick-note.md"));
        await moveTo(rowBox("resources"), { altKey: true });
        expect(shape()).toBe("copies");
        await letGo();
        expect(dropped()).toEqual([["inbox/quick-note.md", "resources", false]]);
        press(row("quick-note.md"));
        await moveTo(rowBox("inbox"), { altKey: true });
        expect(shape()).toBe("copies");
        await letGo();
        expect(drops).toHaveLength(1);
      },
    );

    it("shows the move cursor over Trash even with Alt held down", firstPageTest, async () => {
      await openExplorer();
      press(row("inbox"));
      await moveTo(screen.getByRole("button", { name: "Trash" }), { altKey: true });
      expect(lit()).not.toBeNull();
      expect(shape()).toBe("takes");
      await act(async () => void fireEvent.keyDown(document.body, { key: "Escape" }));
      expect(lit()).toBeNull();
    });

    it("moves the item on a touch drop even with Alt held down", firstPageTest, async () => {
      await openExplorer();
      await openFolder("inbox", "quick-note.md");
      const touch = { pointerType: "touch", altKey: true };
      // The open menu hides the rows from queries by role.
      const resources = rowBox("resources");
      press(row("quick-note.md"), touch);
      await screen.findByRole("menu", undefined, { timeout: 5000 });
      await moveTo(resources, touch);
      expect(shape()).toBe("takes");
      alt("keyDown");
      expect(shape()).toBe("takes");
      await letGo(touch);
      expect(dropped()).toEqual([["inbox/quick-note.md", "resources", false]]);
    });
  });

  it("opens a folder on hover and keeps the dragged folder closed", firstPageTest, async () => {
    await openExplorer();
    press(row("resources"));
    await moveTo(rowBox("resources"));
    await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
    expect(within(explorer()).queryByRole("button", { name: "samples" })).toBeNull();
    await moveTo(rowBox("inbox"));
    expect(within(explorer()).queryByRole("button", { name: "quick-note.md" })).toBeNull();
    // Dropping on a file targets its parent folder.
    await within(explorer()).findByRole("button", { name: "quick-note.md" }, { timeout: 3000 });
    await moveTo(rowBox("quick-note.md"));
    await letGo();
    expect(drops.map(({ drop }) => [drop.item.path, drop.folder.path])).toEqual([
      ["resources", "inbox"],
    ]);
  });

  it("highlights Trash on hover and sends a request only on drop", firstPageTest, async () => {
    const sent: unknown[] = [];
    server.use(
      http.post("/v1/nests/:nestId/trash", async ({ request, params }) => {
        sent.push(await request.json());
        const entry = { id: "trashed-1", name: "inbox", path: "inbox", kind: "container" };
        return HttpResponse.json({ status: "trashed", nestId: params.nestId, entry });
      }),
    );
    await openExplorer();
    const trash = screen.getByRole("button", { name: "Trash" });
    press(row("inbox"));
    await moveTo(rowBox("resources"));
    expect(lit()?.contains(trash)).toBe(false);
    await moveTo(trash);
    expect(lit()?.contains(trash)).toBe(true);
    expect(document.documentElement.dataset.itemDrag).toBe("takes");
    // Pressing Escape should cancel the drag without sending a request.
    fireEvent.keyDown(window, { key: "Escape" });
    await letGo();
    expect(lit()).toBeNull();
    expect(sent).toEqual([]);

    press(row("inbox"));
    await moveTo(trash);
    await letGo();
    await waitFor(() => expect(sent).toEqual([{ path: "inbox", seen: "demo.0" }]));
    expect(drops).toEqual([]);
    expect(lit()).toBeNull();
  });

  it(
    "keeps the highlighted folder when rows shift and updates the drop target on scroll",
    firstPageTest,
    async () => {
      await openExplorer();
      press(row("projects"));
      await moveTo(rowBox("resources"));
      // Another row slides under the pointer while the list changes.
      under = rowBox("archive");
      await openFolder("inbox", "quick-note.md");
      expect(lit()).not.toBeNull();
      await letGo();
      // This time, scrolling should switch the drop target from “resources” to “archive”.
      press(row("projects"));
      await moveTo(rowBox("resources"));
      under = rowBox("archive");
      await act(async () => {
        fireEvent.scroll(explorer());
        await new Promise((resolve) => setTimeout(resolve, 40));
      });
      await letGo();
      expect(drops.map(({ drop }) => drop.folder.path)).toEqual(["resources", "archive"]);
    },
  );

  it(
    "cancels on Escape, loss of window focus, or a missed mouse release",
    firstPageTest,
    async () => {
      await openExplorer();
      const heard = vi.fn();
      document.addEventListener("keydown", heard);
      const ends: (() => unknown)[] = [
        () => fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" }),
        () => fireEvent.blur(window),
        () => moveTo(rowBox("resources"), { buttons: 0 }),
      ];
      for (const end of ends) {
        press(row("inbox"));
        await moveTo(rowBox("resources"));
        expect(lit()).not.toBeNull();
        await act(async () => void (await end()));
        await waitFor(() => expect(lit()).toBeNull());
        expect(label()).toBeNull();
        await letGo();
      }
      document.removeEventListener("keydown", heard);
      expect(heard).not.toHaveBeenCalled();
      expect(drops).toEqual([]);
    },
  );

  it(
    "doesn’t start a drag from a swipe, a secondary click, or a row control",
    firstPageTest,
    async () => {
      await openExplorer();
      const starts: [Element, object?][] = [
        [row("inbox"), { pointerType: "touch" }],
        [row("inbox"), { button: 2, buttons: 2 }],
        [within(explorer()).getByRole("button", { name: "inbox contents" })],
        ...within(rowBox("inbox"))
          .getAllByRole("button")
          .filter((button) => button !== row("inbox"))
          .map((button): [Element] => [button]),
      ];
      for (const [element, init] of starts) {
        press(element, init);
        await moveTo(rowBox("resources"), init);
        expect(label()).toBeNull();
        await letGo();
      }
      expect(drops).toEqual([]);
    },
  );

  it(
    "cancels the current drag and blocks new drags when the setting is off",
    firstPageTest,
    async () => {
      const app = await openExplorer(settings(true));
      press(row("inbox"));
      await moveTo(rowBox("resources"));
      expect(lit()).not.toBeNull();
      act(() => app.setSettings(settings(false)));
      await waitFor(() => expect(lit()).toBeNull());
      await letGo();
      press(row("inbox"));
      await moveTo(rowBox("resources"));
      expect(label()).toBeNull();
      await letGo();
      // With dragging off, a long press should still open the menu and moving the finger should
      // leave it open.
      const [inbox, resources] = [row("inbox"), rowBox("resources")];
      press(inbox, { pointerType: "touch" });
      const menu = await screen.findByRole("menu", undefined, { timeout: 5000 });
      await moveTo(resources, { pointerType: "touch" });
      expect(label()).toBeNull();
      expect(menu).toBeVisible();
      await letGo({ pointerType: "touch" });
      expect(drops).toEqual([]);
    },
  );

  it("briefly highlights the moved item even when it’s open", firstPageTest, async () => {
    await openExplorer();
    await openFolder("inbox", "quick-note.md");
    fireEvent.click(row("quick-note.md"));
    await waitFor(() => expect(row("quick-note.md").getAttribute("aria-current")).toBe("page"));
    press(row("quick-note.md"));
    await moveTo(rowBox("resources"));
    await letGo();
    // Simulate a completed move using a path the list already shows.
    act(() => drops[0]!.land("inbox/quick-note.md"));
    const tinted = () => rowBox("quick-note.md").querySelector(".nido-just-uploaded");
    await waitFor(() => expect(tinted()).not.toBeNull());
    await waitFor(() => expect(tinted()).toBeNull(), { timeout: 4000 });
  });

  it(
    "highlights the moved item only in Pages after a drag from Explorer",
    firstPageTest,
    async () => {
      localStorage.setItem("nido.rightPanel.open", "true");
      await openExplorer(
        settings(true, { left: ["explorer", "projects", "chats"], right: ["pages", "details"] }),
      );
      const pages = await screen.findByRole("navigation", { name: "Pages" }, firstPage);
      const areas = await within(pages).findByRole("button", { name: "areas" });
      await openFolder("resources", "syntax-tour");
      press(row("syntax-tour"));
      await moveTo(areas);
      // Only Pages should highlight the destination, even though the drag started in Explorer.
      expect(pages.querySelector(".nido-drop-target")).not.toBeNull();
      expect(explorer().querySelector(".nido-drop-target")).toBeNull();
      await letGo();
      expect(drops.map(({ drop }) => [drop.item.path, drop.folder.path, drop.list])).toEqual([
        ["resources/syntax-tour", "areas", "pages"],
      ]);
      // Only Pages should expand the destination and highlight the row.
      act(() => drops[0]!.land("areas/health"));
      await waitFor(() => expect(pages.querySelector(".nido-just-uploaded")).not.toBeNull());
      expect(explorer().querySelector(".nido-just-uploaded")).toBeNull();
      expect(within(explorer()).queryByRole("button", { name: "health" })).toBeNull();
    },
  );

  describe("Projects", () => {
    const projects = () => screen.getByRole("navigation", { name: "Projects" });
    const project = (name: string) => within(projects()).getByRole("button", { name });
    const box = (name: string) => project(name).closest<HTMLElement>("[data-drop-path]")!;

    async function openProjects(state?: SettingsStreamState) {
      const app = renderNido(nest, state);
      fireEvent.click(await screen.findByRole("tab", { name: "Projects" }, firstPage));
      const nav = await screen.findByRole("navigation", { name: "Projects" }, firstPage);
      await within(nav).findByRole("button", { name: "General Project" }, firstPage);
      return app;
    }

    it(
      "moves a project into another project and then to the top of the Nest",
      firstPageTest,
      async () => {
        await openProjects();
        press(project("General Project"));
        await moveTo(box("General Project"));
        expect(label()?.textContent).toBe("General Project");
        expect(box("General Project").classList).toContain("opacity-50");
        expect(lit()).toBeNull();
        await moveTo(box("Software Project"));
        expect(lit()).toBe(box("Software Project"));
        await letGo();
        expect(box("General Project").classList).not.toContain("opacity-50");

        // You can still drag a project after filtering the list.
        fireEvent.change(screen.getByRole("textbox", { name: "Search projects" }), {
          target: { value: "general" },
        });
        await waitFor(() => expect(within(projects()).queryByText("Software Project")).toBeNull());
        press(project("General Project"));
        await moveTo(projects());
        expect(lit()).toBe(projects());
        await letGo();
        expect(drops.map(({ drop }) => [drop.item.path, drop.folder.path, drop.list])).toEqual([
          ["projects/general-project", "projects/software-project", "projects"],
          ["projects/general-project", ".", "projects"],
        ]);
        expect(seenPath(drops[0]!.drop.item).seen).toBe("demo.0");
      },
    );

    it("highlights the moved project and scrolls it into view", firstPageTest, async () => {
      await openProjects();
      const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
      press(project("General Project"));
      await moveTo(box("Software Project"));
      await letGo();
      act(() => drops[0]!.land("projects/general-project"));
      const tinted = () => projects().querySelector(".nido-just-uploaded");
      await waitFor(() => expect(tinted()).not.toBeNull());
      expect(box("General Project").contains(tinted())).toBe(true);
      expect(scrolled.mock.contexts).toEqual([box("General Project")]);
      await waitFor(() => expect(tinted()).toBeNull(), { timeout: 4000 });
    });

    it("moves a file from Explorer into the project it lands on", firstPageTest, async () => {
      localStorage.setItem("nido.rightPanel.open", "true");
      await openExplorer(
        settings(true, { left: ["explorer", "pages", "chats"], right: ["projects", "details"] }),
      );
      await screen.findByRole("navigation", { name: "Projects" }, firstPage);
      await within(projects()).findByRole("button", { name: "Software Project" });
      await openFolder("inbox", "quick-note.md");
      press(row("quick-note.md"));
      await moveTo(box("Software Project"));
      expect(lit()).toBe(box("Software Project"));
      await letGo();
      expect(drops.map(({ drop }) => [drop.item.path, drop.folder.path, drop.list])).toEqual([
        ["inbox/quick-note.md", "projects/software-project", "projects"],
      ]);
    });
  });

  describe("Contents", () => {
    const panel = () => document.getElementById("workspace-tabpanel")!;
    const link = (name: string, area = panel()) => within(area).getByRole("link", { name });
    const box = (name: string, area = panel()) =>
      link(name, area).closest<HTMLElement>("[data-drop-path]")!;
    const dropped = () =>
      drops.map(({ drop }) => [drop.item.path, drop.folder.path, drop.list] as const);

    async function openContents(path: string, first: string) {
      const app = renderNido(`${nest}/d/${path}-${compactId(demoItem(path).id ?? "")}`);
      await screen.findByRole("heading", { level: 1, name: path }, firstPage);
      await within(panel()).findByRole("link", { name: first }, firstPage);
      await within(explorer()).findByRole("button", { name: "inbox" }, firstPage);
      return app;
    }

    it("moves an item into a folder in both grid and list layouts", firstPageTest, async () => {
      const app = await openContents("resources", "syntax-tour");
      const address = app.state.location.pathname;
      const drag = async () => {
        press(link("syntax-tour"));
        await moveTo(box("syntax-tour"));
        expect(label()?.textContent).toBe("syntax-tour");
        expect(box("syntax-tour").classList).toContain("opacity-50");
        // The item is already in this folder, so dragging it over itself shows no destination.
        expect(lit()).toBeNull();
        expect(screen.queryByText(/^Move to/)).toBeNull();
        await moveTo(box("samples"));
        expect(lit()).toBe(box("samples"));
        expect(screen.getByText("Move to “samples”")).toBeDefined();
        await letGo();
        expect(screen.queryByText("Move to “samples”")).toBeNull();
      };
      await drag();
      fireEvent.click(screen.getByRole("button", { name: "List" }));
      await within(panel()).findByRole("table");
      await drag();
      expect(dropped()).toEqual([
        ["resources/syntax-tour", "resources/samples", "explorer"],
        ["resources/syntax-tour", "resources/samples", "explorer"],
      ]);
      expect(seenPath(drops[0]!.drop.item).seen).toBe("demo.0");
      expect(app.state.location.pathname).toBe(address);
      // Explorer opens the folder and highlights the moved item.
      act(() => drops[1]!.land("resources/samples/notes.txt"));
      await waitFor(() => expect(row("notes.txt").closest(".nido-just-uploaded")).not.toBeNull());
    });

    it(
      "copies both selected cards when the user holds Alt while dropping them",
      firstPageTest,
      async () => {
        await openContents("resources", "syntax-tour");
        fireEvent.click(link("syntax-tour"), { ctrlKey: true });
        fireEvent.click(link("manual-page"), { ctrlKey: true });
        press(link("syntax-tour"));
        await moveTo(box("samples"), { altKey: true });
        expect(label()?.textContent).toBe("2 items");
        expect(box("manual-page").classList).toContain("opacity-50");
        expect(screen.getByText("Copy to “samples”")).toBeDefined();
        await letGo({ altKey: true });
        expect(drops.map(({ drop }) => [drop.items.length, drop.copy])).toEqual([[2, true]]);
      },
    );

    it("moves items between Contents and the sidebar", firstPageTest, async () => {
      await openContents("resources", "syntax-tour");
      await openFolder("inbox", "quick-note.md");
      press(row("quick-note.md"));
      await moveTo(box("manual-page"));
      expect(lit()).toBe(box("manual-page"));
      // Dropping on a file moves the item into the folder on screen, just like dropping between
      // cards.
      await moveTo(box("health.nido-ref"));
      expect(screen.getByText("Move to “resources”")).toBeDefined();
      expect(box("health.nido-ref").classList).not.toContain("nido-drop-target");
      await letGo();

      press(link("syntax-tour"));
      await moveTo(rowBox("areas"));
      expect(explorer().contains(lit())).toBe(true);
      expect(screen.queryByText(/^Move to/)).toBeNull();
      await letGo();
      expect(dropped()).toEqual([
        ["inbox/quick-note.md", "resources", "explorer"],
        ["resources/syntax-tour", "areas", "explorer"],
      ]);
      expect(seenPath(drops[0]!.drop.folder).seen).toBe("demo.0");
    });

    it(
      "shows the subfolder or the current folder in the Copy to label",
      firstPageTest,
      async () => {
        await openContents("resources", "syntax-tour");
        press(link("syntax-tour"));
        await moveTo(box("samples"), { altKey: true });
        expect(screen.getByText("Copy to “samples”")).toBeDefined();
        await moveTo(box("health.nido-ref"), { altKey: true });
        expect(screen.getByText("Copy to “resources”")).toBeDefined();
        await letGo({ altKey: true });
        expect(drops.map(({ drop }) => [drop.folder.path, drop.copy])).toEqual([
          ["resources", true],
        ]);
      },
    );

    it("shows the destination only in the panel under the pointer", firstPageTest, async () => {
      await openContents("resources", "syntax-tour");
      fireEvent.contextMenu(row("inbox"), { clientX: 10, clientY: 10 });
      fireEvent.click(await screen.findByRole("menuitem", { name: "Open in…" }));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Right panel" }));
      const side = await screen.findByRole("complementary", { name: "Right panel" });
      await within(side).findByRole("link", { name: "quick-note.md" });
      press(link("syntax-tour"));
      await moveTo(box("quick-note.md", side));
      expect(screen.getAllByText(/^Move to/).map((one) => one.textContent)).toEqual([
        "Move to “inbox”",
      ]);
      expect(box("syntax-tour").classList).toContain("opacity-50");
      await letGo();
      expect(dropped()).toEqual([["resources/syntax-tour", "inbox", "explorer"]]);
    });

    it("doesn’t start a drag on a card’s menu button", firstPageTest, async () => {
      await openContents("resources", "syntax-tour");
      press(within(panel()).getByRole("button", { name: "More actions for syntax-tour" }));
      await moveTo(box("samples"));
      expect(label()).toBeNull();
      await letGo();
      expect(drops).toEqual([]);
    });
  });

  it("stops waiting after 10s for a hidden item to appear", firstPageTest, async () => {
    await openExplorer();
    await openFolder("resources", "samples");
    const hidden = "~$draft.docx";
    const showHidden = (shown: boolean) =>
      act(() => {
        localStorage.setItem("nido.showHidden", String(shown));
        resetShowHiddenForTests();
      });
    const dropIt = async () => {
      press(row("inbox"));
      await moveTo(rowBox("resources"));
      await letGo();
    };
    const tinted = () => explorer().querySelector(".nido-just-uploaded");
    await dropIt();
    // Reveal the hidden file before the 10s wait expires.
    act(() => drops[0]!.land(`resources/${hidden}`));
    showHidden(true);
    await waitFor(() => expect(tinted()).not.toBeNull());
    await waitFor(() => expect(tinted()).toBeNull(), { timeout: 4000 });
    showHidden(false);
    await waitFor(() => expect(within(explorer()).queryByText(hidden)).toBeNull());

    await dropIt();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    act(() => drops[1]!.land(`resources/${hidden}`));
    act(() => vi.advanceTimersByTime(10_000));
    vi.useRealTimers();
    showHidden(true);
    await within(explorer()).findByText(hidden);
    expect(tinted()).toBeNull();
  });

  it("cancels the drag when the source list disappears", firstPageTest, async () => {
    await openExplorer();
    press(row("inbox"));
    await moveTo(rowBox("resources"));
    expect(label()).not.toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Pages" }));
    await screen.findByRole("navigation", { name: "Pages" });
    await waitFor(() => expect(label()).toBeNull());
    await letGo();
    expect(drops).toEqual([]);
  });

  it("preserves row accessibility attributes and click behavior", firstPageTest, async () => {
    const read = () =>
      [rowBox("inbox"), ...rowBox("inbox").querySelectorAll("*")].map((element) =>
        [...element.attributes]
          .filter(({ name }) => name === "role" || name === "tabindex" || name.startsWith("aria-"))
          .map(({ name, value }) => `${name}=${value}`),
      );
    const app = await openExplorer(settings(false));
    const before = read();
    act(() => app.setSettings(settings(true)));
    expect(read()).toEqual(before);
    press(row("inbox"));
    await letGo();
    fireEvent.click(row("inbox"));
    await waitFor(() => expect(row("inbox").getAttribute("aria-current")).toBe("page"));
    expect(drops).toEqual([]);
  });
});
