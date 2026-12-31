import { compactId } from "@nido/core/addresses";
import type { Decorator, Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { expect, waitFor, within } from "storybook/test";
import { DataSourceProvider } from "@/api/data-source";
import { demoItem } from "../../../../.storybook/demo-items";
import { demoNestParam, NidoAppStory } from "../../../../.storybook/story-router";

/** Use a writable workspace so the sidebar accepts drags. */
const withMoves: Decorator = (Story) => (
  <DataSourceProvider liveChanges={false} sealedHtml={false} moves>
    <Story />
  </DataSourceProvider>
);

const meta = {
  title: "Nido/Drag/ItemDrag",
  tags: ["autodocs"],
  component: NidoAppStory,
  parameters: {
    layout: "fullscreen",
    demoHandlers: [
      http.get("/v1/nests/:nestId/transfers", () => HttpResponse.json({ transfers: [] })),
    ],
    docs: {
      description: {
        component:
          "Drag an item in Explorer, Pages, Projects, or Contents with a mouse or pen. On a touch screen, hold the item until its menu opens, then move your finger. The card or row fades and the item’s icon and name follow the pointer. In Explorer and Pages, hold the item over a closed folder for 500ms to open it. In Contents, the label at the bottom shows where the item will go. With a mouse or pen, hold Alt (Option on a Mac) as you drop the item into a folder to copy it. Dropping it on Trash always moves it to trash. Drop it on a highlighted destination or on Trash. A blocked cursor means you can’t drop it there.",
      },
      story: { inline: false, height: "40rem" },
    },
  },
  args: { address: `/n/${demoNestParam}` },
  decorators: [withMoves],
  beforeEach: () => localStorage.removeItem("nido.leftPanel.open"),
} satisfies Meta<typeof NidoAppStory>;

export default meta;
type Story = StoryObj<typeof meta>;

const loaded = { timeout: 15_000 };
const mouse = { pointerId: 1, pointerType: "mouse", isPrimary: true, bubbles: true };

const middle = (element: Element) => {
  const { left, top, width, height } = element.getBoundingClientRect();
  return { clientX: left + width / 2, clientY: top + height / 2 };
};

/** Start dragging the source row and hold the mouse button down over the destination. */
async function dragOver(canvasElement: HTMLElement, from: string, to: string | HTMLElement) {
  const explorer = await within(canvasElement).findByRole(
    "navigation",
    { name: "Explorer" },
    loaded,
  );
  const row = (name: string) => within(explorer).findByRole("button", { name }, loaded);
  const inbox = await within(explorer).findByRole("button", { name: "inbox contents" }, loaded);
  if (inbox.getAttribute("aria-expanded") !== "true") inbox.click();
  await dragRow(await row(from), typeof to === "string" ? await row(to) : to);
  return explorer;
}

/** Press on `start` and move the pointer to `end` without letting go. */
async function dragRow(start: HTMLElement, end: HTMLElement, altKey = false) {
  start.dispatchEvent(
    new PointerEvent("pointerdown", { ...mouse, ...middle(start), button: 0, buttons: 1 }),
  );
  const move = () =>
    document.body.dispatchEvent(
      new PointerEvent("pointermove", { ...mouse, ...middle(end), buttons: 1, altKey }),
    );
  await waitFor(() => {
    move();
    expect(document.querySelector("[data-drag-label]")).not.toBeNull();
  });
  await new Promise(requestAnimationFrame);
  move();
}

const letGo = () =>
  document.body.dispatchEvent(new PointerEvent("pointercancel", { ...mouse, buttons: 0 }));

/** The destination folder lights up as the page passes over it. */
export const OverFolder: Story = {
  play: async ({ canvasElement }) => {
    const explorer = await dragOver(canvasElement, "quick-note.md", "archive");
    await waitFor(() => expect(explorer.querySelector(".nido-drop-target")).not.toBeNull());
    await expect(document.querySelector("[data-drag-label]")).toHaveTextContent("quick-note.md");
    // The label should fit its contents and let pointer events reach the folder below.
    const label = document.querySelector("[data-drag-label]")!;
    await expect(label.getBoundingClientRect().width).toBeLessThan(200);
    await expect(getComputedStyle(label).pointerEvents).toBe("none");
  },
};

/** Both selected rows fade, and the label beside the pointer reads “2 items”. */
export const Several: Story = {
  name: "Drag two selected items",
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const explorer = await canvas.findByRole("navigation", { name: "Explorer" }, loaded);
    const from = await within(explorer).findByRole("button", { name: "areas" }, loaded);
    const other = within(explorer).getByRole("button", { name: "code" });
    const press = { bubbles: true, cancelable: true, ctrlKey: true };
    from.dispatchEvent(new MouseEvent("click", press));
    await waitFor(() => expect(canvas.getByText("1 selected")).toBeVisible());
    other.dispatchEvent(new MouseEvent("click", press));
    await waitFor(() => expect(canvas.getByText("2 selected")).toBeVisible());
    await dragRow(from, within(explorer).getByRole("button", { name: "archive" }));
    await waitFor(() => expect(explorer.querySelector(".nido-drop-target")).not.toBeNull());
    await expect(document.querySelector("[data-drag-label]")).toHaveTextContent("2 items");
    for (const row of [from, other]) {
      await expect(row.closest("[data-row-index]")).toHaveClass("opacity-50");
    }
  },
};

/** Drag a page over Trash to highlight the row. */
export const OverTrash: Story = {
  name: "Drag a page over Trash",
  play: async ({ canvasElement }) => {
    const trash = await within(canvasElement).findByRole("button", { name: "Trash" }, loaded);
    const explorer = await dragOver(canvasElement, "quick-note.md", trash);
    await waitFor(() => expect(trash.closest(".nido-drop-target")).not.toBeNull());
    await expect(explorer.querySelector(".nido-drop-target")).toBeNull();
    // The label should appear above the pointer so it stays inside the window.
    const label = document.querySelector("[data-drag-label]")!;
    await expect(label).toHaveTextContent("quick-note.md");
    await expect(label.getBoundingClientRect().bottom).toBeLessThan(middle(trash).clientY);
  },
};

/** The label follows the pointer and shows the title of the project you’re dragging. */
export const OverProject: Story = {
  name: "Drag one project into another",
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    (await canvas.findByRole("tab", { name: "Projects" }, loaded)).click();
    const projects = await canvas.findByRole("navigation", { name: "Projects" }, loaded);
    const from = await within(projects).findByRole("button", { name: "General Project" }, loaded);
    const to = within(projects).getByRole("button", { name: "Software Project" });
    await dragRow(from, to);
    await waitFor(() => expect(to.closest(".nido-drop-target")).not.toBeNull());
    await expect(document.querySelector("[data-drag-label]")).toHaveTextContent("General Project");
    await expect(from.closest("[data-drop-path]")).toHaveClass("opacity-50");
  },
};

/** The folder’s card lights up and the label at the bottom shows where the file will move. */
export const OverCard: Story = {
  name: "Drag a card onto a folder in Contents",
  args: { address: `/n/${demoNestParam}/d/resources-${compactId(demoItem("resources").id ?? "")}` },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const from = await canvas.findByRole("link", { name: "syntax-tour" }, loaded);
    const to = canvas.getByRole("link", { name: "samples" });
    await dragRow(from, to);
    await waitFor(() => expect(to.closest(".nido-drop-target")).not.toBeNull());
    await expect(within(document.body).getByText("Move to “samples”")).toBeVisible();
    await expect(from.closest("[data-drop-path]")).toHaveClass("opacity-50");
  },
};

/**
 * Drag the card over “samples” and hold Alt (Option on a Mac). The pointer shows a plus and the
 * label reads **Copy to “samples”**.
 */
export const Copying: Story = {
  name: "Copy a card into a folder in Contents",
  args: OverCard.args,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const from = await canvas.findByRole("link", { name: "syntax-tour" }, loaded);
    const to = canvas.getByRole("link", { name: "samples" });
    await dragRow(from, to, true);
    await waitFor(() => expect(to.closest(".nido-drop-target")).not.toBeNull());
    await expect(within(document.body).getByText("Copy to “samples”")).toBeVisible();
    await expect(getComputedStyle(document.body).cursor).toBe("copy");
  },
};

/**
 * Hold a folder until its menu opens, then drag it. The menu closes and the folder name appears
 * above your finger.
 */
export const ByTouch: Story = {
  name: "Drag a folder by touch",
  play: async ({ canvasElement }) => {
    const explorer = await within(canvasElement).findByRole(
      "navigation",
      { name: "Explorer" },
      loaded,
    );
    const from = await within(explorer).findByRole("button", { name: "inbox" }, loaded);
    const to = await within(explorer).findByRole("button", { name: "projects" }, loaded);
    const finger = { ...mouse, pointerType: "touch", button: 0, buttons: 1 };
    from.dispatchEvent(new PointerEvent("pointerdown", { ...finger, ...middle(from) }));
    const page = within(document.body);
    const menu = await page.findByRole("menu", undefined, loaded);
    // Move over the part of the destination row hidden by the menu. The folder should light up as
    // soon as the menu closes, even if the finger stays still.
    const at = await waitFor(() => {
      const point = { ...middle(to), clientX: menu.getBoundingClientRect().left + 10 };
      const covering = document.elementFromPoint(point.clientX, point.clientY);
      expect(menu.contains(covering)).toBe(true);
      expect(menu.getAnimations()).toHaveLength(0);
      return point;
    });
    document.body.dispatchEvent(new PointerEvent("pointermove", { ...finger, ...at }));
    await waitFor(() => expect(explorer.querySelector(".nido-drop-target")).not.toBeNull());
    await waitFor(() => expect(page.queryByRole("menu")).toBeNull());
    const label = document.querySelector("[data-drag-label]")!;
    await expect(label.getBoundingClientRect().bottom).toBeLessThan(at.clientY);
  },
};

/** Dragging a folder over its contents fades both rows and shows a blocked cursor. */
export const Refused: Story = {
  play: async ({ canvasElement }) => {
    const explorer = await dragOver(canvasElement, "inbox", "quick-note.md");
    await expect(explorer.querySelector(".nido-drop-target")).toBeNull();
    await expect(getComputedStyle(document.body).cursor).toBe("not-allowed");
    const inside = within(explorer).getByRole("button", { name: "quick-note.md" });
    await expect(inside.closest("[data-row-index]")).toHaveClass("opacity-50");
  },
};

/** Dragging is unavailable in the read-only demo. */
export const Demo: Story = {
  decorators: [
    (Story) => (
      <DataSourceProvider liveChanges={false} sealedHtml={false} moves={false}>
        <Story />
      </DataSourceProvider>
    ),
  ],
  play: async ({ canvasElement }) => {
    const explorer = await within(canvasElement).findByRole(
      "navigation",
      { name: "Explorer" },
      loaded,
    );
    const from = await within(explorer).findByRole("button", { name: "inbox" }, loaded);
    const to = await within(explorer).findByRole("button", { name: "archive" }, loaded);
    from.dispatchEvent(
      new PointerEvent("pointerdown", { ...mouse, ...middle(from), button: 0, buttons: 1 }),
    );
    for (let moves = 0; moves < 3; moves += 1) {
      document.body.dispatchEvent(
        new PointerEvent("pointermove", { ...mouse, ...middle(to), buttons: 1 }),
      );
      await new Promise(requestAnimationFrame);
    }
    await expect(document.querySelector("[data-drag-label]")).toBeNull();
    await expect(explorer.querySelector(".nido-drop-target")).toBeNull();
    letGo();
  },
};

/** Canceling the drag clears the label, highlight, and faded rows. */
export const Ended: Story = {
  play: async ({ canvasElement }) => {
    const explorer = await dragOver(canvasElement, "quick-note.md", "archive");
    await waitFor(() => expect(explorer.querySelector(".nido-drop-target")).not.toBeNull());
    letGo();
    await waitFor(() => expect(explorer.querySelector(".nido-drop-target")).toBeNull());
    await expect(document.querySelector("[data-drag-label]")).toBeNull();
    await expect(explorer.querySelector(".opacity-50")).toBeNull();
    await expect(getComputedStyle(document.body).cursor).not.toBe("not-allowed");
  },
};
