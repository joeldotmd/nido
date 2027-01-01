import type { MoveBlocksAnswer, PageBlock, PageDocument } from "@nido/core/content-contract";
import { Toaster, toast } from "@nido/ui";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { useEffect, useMemo } from "react";
import { expect, fireEvent, fn, screen, userEvent, waitFor, within } from "storybook/test";
import { demoItem } from "../../../../.storybook/demo-items";
import { withWorkspace } from "../../../../.storybook/story-router";
import { demoAnswers } from "@/demo/demo-answers";
import { pageDocumentToTiptap, type PageLinks } from "./page-document-to-tiptap";
import { PageEditor } from "./PageEditor";
import { isMacPlatform } from "../use-show-hidden";

const text = "Book the *hotel*.\n\nThe passports are in the desk.\n";
const block = (key: string, start: number, words: string): PageBlock => {
  const range = { start, end: start + words.length };
  const inline = [{ type: "text" as const, value: words, range }];
  return {
    key,
    id: null,
    range,
    byteRange: range,
    contentRange: range,
    data: { type: "paragraph", inline },
    children: [],
  };
};
const page: PageDocument = {
  schema: "nido.page-document.v1",
  pageId: "01900000-0000-7000-8000-000000000021",
  revision: "r0",
  text,
  bom: false,
  writable: true,
  frontmatter: null,
  metadata: { role: null, issues: [] },
  blocks: [block("b0", 0, "Book the hotel."), block("b1", 19, "The passports are in the desk.")],
};
const links: PageLinks = {
  item: ({ path }) => ({ href: path, route: path }),
  raw: (path) => path,
};
const target = {
  nestId: demoAnswers.nest.id,
  id: demoItem("inbox/quick-note.md").id,
  path: "inbox/quick-note.md",
};

const readAgain = fn();
const sent = fn();
let moves = 0;

/** Capture the move request and return the supplied response. */
const answers = (answer: MoveBlocksAnswer, status = 200) => ({
  demoHandlers: [
    http.post("/v1/nests/:nestId/items/document/move-blocks", async ({ request }) => {
      sent(await request.json());
      return HttpResponse.json(answer, { status });
    }),
  ],
});

/** A page open for typing. */
function MovingPage() {
  const content = useMemo(() => pageDocumentToTiptap(page, links), []);
  useEffect(() => () => toast.close(), []);
  return (
    <div className="nido-markdown mx-auto max-w-xl px-10 py-8">
      <PageEditor
        content={content}
        tabKey="story"
        saving={{ document: page, target, name: "Trip plan", readAgain, readAt: 0, links }}
      />
      <Toaster position="bottom-right" />
    </div>
  );
}

const meta = {
  title: "Nido/Page/MoveBlockDialog",
  tags: ["autodocs"],
  component: MovingPage,
  decorators: [withWorkspace],
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "“Move to…” from a block's menu: the window, then the move and the message that says how it went.",
      },
      story: { inline: false, height: "40rem" },
    },
  },
  beforeEach: () => {
    readAgain.mockClear();
    sent.mockClear();
    moves = 0;
  },
} satisfies Meta<typeof MovingPage>;

export default meta;
type Story = StoryObj<typeof meta>;

const dark = { globals: { theme: "dark" } };

/** Opens the first block's menu and picks "Move to…". */
async function openWindow(canvas: HTMLElement) {
  const words = await within(canvas).findByText("Book the hotel.");
  await waitFor(() => expect(words.closest("[contenteditable=true]")).not.toBeNull());
  const handle = await waitFor(() => {
    const box = words.getBoundingClientRect();
    fireEvent.pointerMove(words, {
      pointerType: "mouse",
      clientX: box.left + 5,
      clientY: box.top + 5,
    });
    return screen.getByRole("button", { name: "Block actions" });
  });
  await userEvent.click(handle);
  await userEvent.click(await screen.findByRole("menuitem", { name: "Move to…" }));
  return within(await screen.findByRole("dialog", { name: "Move to" }));
}

/** Select the named destination, check the preview, and press Move. */
async function moveTo(canvas: HTMLElement, name: string, sentence: string) {
  const dialog = await openWindow(canvas);
  await userEvent.click(await dialog.findByRole("button", { name }));
  await dialog.findByText(sentence);
  await userEvent.click(dialog.getByRole("button", { name: "Move" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Move to" })).toBeNull());
}

const lisbon = { path: "inbox/tagged-note.md", revision: "t1" };
const moved: MoveBlocksAnswer = {
  status: "moved",
  changeId: "01900000-0000-7000-8000-0000000000c1",
  source: { path: target.path, revision: "r1" },
  targets: [lisbon],
  links: { updated: 0, skipped: [] },
};

/** While the window is open, the block stays tinted. Closing it leaves the page as it was. */
export const Canceled: Story = {
  play: async ({ canvasElement }) => {
    const dialog = await openWindow(canvasElement);
    await waitFor(() =>
      expect(canvasElement.querySelector(".nido-picked-block")).toHaveTextContent(
        "Book the hotel.",
      ),
    );
    await userEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(canvasElement.querySelector(".nido-picked-block")).toBeNull());
    await expect(canvasElement.querySelector("[contenteditable=true]")).toHaveFocus();
    await expect(sent).not.toHaveBeenCalled();
  },
};

/** Ctrl+Shift+P (⇧⌘P on Mac) opens the window for the block with the cursor, not for two blocks. */
export const OpenedWithKeyboard: Story = {
  play: async ({ canvasElement }) => {
    const words = await within(canvasElement).findByText("The passports are in the desk.");
    await waitFor(() => expect(words.closest("[contenteditable=true]")).not.toBeNull());
    const [down, up] = isMacPlatform() ? ["{Meta>}", "{/Meta}"] : ["{Control>}", "{/Control}"];
    const moveKeys = `${down}{Shift>}[KeyP]{/Shift}${up}`;
    await userEvent.click(words);
    await userEvent.keyboard(`${down}a${up}`);
    await userEvent.keyboard(moveKeys);
    await expect(screen.queryByRole("dialog", { name: "Move to" })).toBeNull();
    await userEvent.click(words);
    await userEvent.keyboard(moveKeys);
    await screen.findByRole("dialog", { name: "Move to" });
    await waitFor(() =>
      expect(canvasElement.querySelector(".nido-picked-block")).toHaveTextContent(
        "The passports are in the desk.",
      ),
    );
  },
};

/**
 * The request includes the block's saved position. The editor reloads the source page after the
 * move.
 */
export const Moved: Story = {
  parameters: answers(moved),
  play: async ({ canvasElement }) => {
    await moveTo(
      canvasElement,
      "tagged-note.md",
      "This block will be added to the end of “tagged-note”.",
    );
    const message = await screen.findByRole("dialog", { name: "Moved to “tagged-note”" });
    within(message).getByRole("button", { name: "Open" });
    await expect(sent).toHaveBeenCalledWith({
      path: target.path,
      revision: "r0",
      blocks: { parent: null, from: 0, to: 1 },
      target: "inbox/tagged-note.md",
      targetSeen: "demo.0",
    });
    await expect(readAgain).toHaveBeenCalled();
  },
};
export const MovedDark: Story = { ...Moved, ...dark };

/** Undo restores the source and leaves the edited copy at the destination. */
export const UndoKeepsEditedCopy: Story = {
  parameters: {
    demoHandlers: [
      ...answers(moved).demoHandlers,
      http.post("/v1/nests/:nestId/undos", async ({ request }) => {
        sent(await request.json());
        return HttpResponse.json({ id: "undo" }, { status: 202 });
      }),
      http.get("/v1/nests/:nestId/undos/undo", () =>
        HttpResponse.json({
          id: "undo",
          state: "complete",
          undid: "change",
          steps: [{ action: "move-blocks", id: "step", path: target.path, kept: [lisbon.path] }],
        }),
      ),
    ],
  },
  play: async ({ canvasElement }) => {
    await moveTo(
      canvasElement,
      "tagged-note.md",
      "This block will be added to the end of “tagged-note”.",
    );
    const message = await screen.findByRole("dialog", { name: "Moved to “tagged-note”" });
    await userEvent.click(within(message).getByRole("button", { name: "Undo" }));
    const kept = await screen.findByRole("dialog", { name: "Copy still at destination." });
    await expect(within(kept).getByText("The block is back on this page.")).toBeVisible();
    await expect(within(kept).getByText("A copy remains in “tagged-note”.")).toBeVisible();
    await expect(sent).toHaveBeenLastCalledWith({
      changeId: "01900000-0000-7000-8000-0000000000c1",
    });
    await expect(readAgain).toHaveBeenCalledTimes(2);
  },
};
export const UndoKeepsEditedCopyDark: Story = { ...UndoKeepsEditedCopy, ...dark };

const changeIds = ["c1", "c2"].map((end) => `01900000-0000-7000-8000-0000000000${end}`);

/** Press the undo shortcut twice to undo the newer move first and the older one second. */
export const KeyboardUndoNewestFirst: Story = {
  parameters: {
    demoHandlers: [
      http.post("/v1/nests/:nestId/items/document/move-blocks", () => {
        moves += 1;
        return HttpResponse.json({ ...moved, changeId: changeIds[moves - 1]! });
      }),
      http.post("/v1/nests/:nestId/undos", async ({ request }) => {
        sent(await request.json());
        return HttpResponse.json({ id: "undo" }, { status: 202 });
      }),
      http.get("/v1/nests/:nestId/undos/undo", () =>
        HttpResponse.json({ id: "undo", state: "complete", undid: "change", steps: [] }),
      ),
    ],
  },
  play: async ({ canvasElement }) => {
    const sentence = "This block will be added to the end of “tagged-note”.";
    await moveTo(canvasElement, "tagged-note.md", sentence);
    await waitFor(() => expect(readAgain).toHaveBeenCalledTimes(1));
    await moveTo(canvasElement, "tagged-note.md", sentence);
    await waitFor(() => expect(readAgain).toHaveBeenCalledTimes(2));
    const keys = isMacPlatform() ? "{Meta>}z{/Meta}" : "{Control>}z{/Control}";
    canvasElement.querySelector<HTMLElement>("[contenteditable=true]")!.focus();
    await userEvent.keyboard(keys);
    await waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
    await userEvent.keyboard(keys);
    await waitFor(() => expect(sent).toHaveBeenCalledTimes(2));
    await expect(sent.mock.calls).toEqual([
      [{ changeId: changeIds[1] }],
      [{ changeId: changeIds[0] }],
    ]);
  },
};

/** Reload the source page if the move request fails. The block may already have moved. */
export const ReloadAfterLostResponse: Story = {
  parameters: {
    demoHandlers: [
      http.post("/v1/nests/:nestId/items/document/move-blocks", () => HttpResponse.error()),
    ],
  },
  play: async ({ canvasElement }) => {
    await moveTo(
      canvasElement,
      "tagged-note.md",
      "This block will be added to the end of “tagged-note”.",
    );
    await waitFor(() => expect(readAgain).toHaveBeenCalledTimes(1));
  },
};

/** The first line becomes the new page's title. */
export const MovedToFolder: Story = {
  parameters: answers(moved),
  play: async ({ canvasElement }) => {
    await moveTo(
      canvasElement,
      "projects",
      "This block will become a new page titled “Book the hotel.” in “projects”.",
    );
    await screen.findByRole("dialog", { name: "Moved to “projects”" });
    await expect(sent).toHaveBeenCalledWith(
      expect.objectContaining({ target: "projects", newPages: "one" }),
    );
  },
};

/** The block was added to the other page but couldn't be taken out of this one. */
export const InBothPages: Story = {
  parameters: answers({ status: "in-both", reason: "changed", targets: [lisbon] }),
  play: async ({ canvasElement }) => {
    await moveTo(
      canvasElement,
      "tagged-note.md",
      "This block will be added to the end of “tagged-note”.",
    );
    const message = await screen.findByRole("dialog", { name: "Original block still here." });
    await expect(
      within(message).getByText("The block was copied to the destination."),
    ).toBeVisible();
  },
};
export const InBothPagesDark: Story = { ...InBothPages, ...dark };

/** Move reports that the destination is read-only and leaves the source unchanged. */
export const ReadOnlyDestination: Story = {
  parameters: answers({ status: "read-only", page: "target" }, 409),
  play: async ({ canvasElement }) => {
    await moveTo(
      canvasElement,
      "tagged-note.md",
      "This block will be added to the end of “tagged-note”.",
    );
    const message = await screen.findByRole("dialog", { name: "Page is read-only." });
    await expect(within(message).getByText("Page: “tagged-note”")).toBeVisible();
    await expect(canvasElement).toHaveTextContent("Book the hotel.");
  },
};
