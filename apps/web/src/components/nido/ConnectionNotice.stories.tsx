import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect } from "react";
import { expect, userEvent, waitFor, within } from "storybook/test";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Toaster,
  toast,
} from "@nido/ui";
import { apiConnection } from "@/api/api-connection";
import { ConnectionNotice } from "./ConnectionNotice";
import { failedSaveToast } from "./page/page-save-alerts";
import { tryingAgainIn, unableToSave } from "./page/save-sentences";

const meta = {
  title: "Nido/ConnectionNotice",
  tags: ["autodocs"],
  component: ConnectionNotice,
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "Every request and stream reports the connection state through `api-connection`. The page shows one notice while the server is unreachable. Close hides it until the connection returns and drops again. When the server responds, the notice disappears and all active queries reload.\n\nIn a chat or on New chat, the notice sits directly above the message box and matches its width. On other pages or over a dialog or sheet, it sits at the bottom center of the window. Pressing it leaves dialogs and menus open. Settings has no separate banner.\n\nAt the bottom of the window, the notice fits its content on wider screens and matches the toast width on phones. Toasts appear in front. On phones, they cover the text but leave the top edge visible.",
      },
    },
  },
  beforeEach: () => apiConnection.report("unreachable"),
} satisfies Meta<typeof ConnectionNotice>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * `transform-gpu` makes this box the containing block for the fixed notice, so each story keeps its
 * notice inside its own frame on the Docs page.
 */
const inFrame: Story["decorators"] = [
  (Story) => (
    <div className="relative h-32 transform-gpu">
      <Story />
    </div>
  ),
];

export const Unreachable: Story = {
  decorators: inFrame,
  play: async ({ canvasElement }) => {
    const notice = within(canvasElement).getByRole("status");
    await expect(notice).toHaveTextContent(/^Unable to connect to the server\.$/);
    // The shared Alert's warning style and panel corners, not a pill.
    await expect(notice).toHaveAttribute("data-slot", "alert");
    const panel = document.createElement("div");
    panel.className = "rounded-surface";
    canvasElement.append(panel);
    await expect(getComputedStyle(notice).borderRadius).toBe(getComputedStyle(panel).borderRadius);
    panel.remove();
  },
};

export const Live: Story = {
  decorators: inFrame,
  beforeEach: () => apiConnection.report("live"),
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("status")).toBeEmptyDOMElement();
  },
};

/** Check that the dialog or menu stays open after pressing the text and then Close. */
async function pressesLeaveOpen(open: () => HTMLElement) {
  const notice = within(document.body)
    .getByText(/^Unable to connect/)
    .closest("[role=status]");
  await expect(notice).toBeVisible();
  await userEvent.click(within(notice as HTMLElement).getByText(/^Unable to connect/));
  await expect(open()).toBeVisible();
  await userEvent.click(within(notice as HTMLElement).getByLabelText("Close"));
  await expect(notice).toBeEmptyDOMElement();
  // Give the dialog or menu time to start closing.
  await new Promise((resolve) => setTimeout(resolve, 100));
  await expect(open()).toBeVisible();
  await expect(open()).not.toHaveAttribute("data-closed");
}

/** Pressing or closing the notice leaves the dialog open. */
export const OverADialog: Story = {
  render: () => (
    <>
      <Dialog defaultOpen>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Settings</DialogTitle>
        </DialogContent>
      </Dialog>
      <ConnectionNotice />
    </>
  ),
  play: async () => {
    const body = within(document.body);
    const dialog = await body.findByRole("dialog", { name: "Settings" });
    // The dialog can be fully transparent in its first frame, even with reduced motion.
    await waitFor(() => expect(dialog).toBeVisible());
    await pressesLeaveOpen(() => body.getByRole("dialog", { name: "Settings" }));
  },
};

/** Pressing or closing the notice leaves the menu open. */
export const OverAMenu: Story = {
  render: () => (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger>More</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Rename</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConnectionNotice />
    </>
  ),
  play: async ({ canvas }) => {
    const body = within(document.body);
    await userEvent.click(canvas.getByRole("button", { name: "More" }));
    await body.findByRole("menu");
    await pressesLeaveOpen(() => body.getByRole("menu"));
  },
};

/** The notice as `App` shows it, on the page itself, with failed saves' toasts. */
function WithFailedSave({ saves = ["Trip plan"] }: { saves?: string[] }) {
  useEffect(() => {
    for (const name of saves) {
      toast.add(
        failedSaveToast({
          id: `failed-save-${name}`,
          title: unableToSave(name),
          line: tryingAgainIn(5),
        }),
      );
    }
    return () => toast.close();
  }, [saves]);
  return (
    <>
      <ConnectionNotice />
      <Toaster />
    </>
  );
}

/** Where the toast and the notice overlap, and whether the toast is the one in front there. */
async function toastInFront() {
  const body = within(document.body);
  const front = await body.findByRole("dialog", { name: "Unable to save “Trip plan”" });
  const notice = body.getByRole("status");
  let overlap = { left: 0, top: 0, right: 0, bottom: 0 };
  await waitFor(() => {
    const toastBox = front.getBoundingClientRect();
    const noticeBox = notice.getBoundingClientRect();
    overlap = {
      left: Math.max(toastBox.left, noticeBox.left),
      top: Math.max(toastBox.top, noticeBox.top),
      right: Math.min(toastBox.right, noticeBox.right),
      bottom: Math.min(toastBox.bottom, noticeBox.bottom),
    };
    expect(overlap.right - overlap.left).toBeGreaterThan(8);
    expect(overlap.bottom - overlap.top).toBeGreaterThan(8);
  });
  const there = document.elementFromPoint(
    (overlap.left + overlap.right) / 2,
    (overlap.top + overlap.bottom) / 2,
  );
  expect(front.contains(there)).toBe(true);
  return { front, notice };
}

/**
 * On a wide screen, from `sm` up, the notice sits at the bottom center and a failed save's toast at
 * the bottom right. At this width they overlap, and the toast is in front.
 */
export const ToastInFrontOnWideScreens: Story = {
  render: () => <WithFailedSave />,
  globals: { viewport: { value: "tablet" } },
  play: async () => {
    const { notice } = await toastInFront();
    // The notice stays centered at the bottom.
    const box = notice.getBoundingClientRect();
    expect((box.left + box.right) / 2).toBeCloseTo(window.innerWidth / 2, 0);
  },
};

/**
 * On a phone the notice sits at the bottom, at the toast's width, with the toast in front. Only the
 * notice's top edge, 12px, shows above the toast, and its words stay behind it.
 */
export const ToastInFrontOnPhones: Story = {
  render: () => <WithFailedSave />,
  globals: { viewport: { value: "phone" } },
  play: async () => {
    const { front, notice } = await toastInFront();
    const toastBox = front.getBoundingClientRect();
    const noticeBox = notice.getBoundingClientRect();
    expect(noticeBox.width).toBeCloseTo(toastBox.width, 0);
    expect(noticeBox.left).toBeCloseTo(toastBox.left, 0);
    await waitFor(() => {
      const top = notice.getBoundingClientRect().top;
      expect(front.getBoundingClientRect().top - top).toBeCloseTo(12, 0);
    });
    const words = within(notice).getByText(/^Unable to connect/);
    expect(words.getBoundingClientRect().top).toBeGreaterThanOrEqual(toastBox.top);
  },
};

/** Only the notice's top edge, 12px, shows above the highest toast once nothing moves. */
async function stripAbove(notice: HTMLElement, height: () => number) {
  await waitFor(() => {
    expect(height() - notice.getBoundingClientRect().top).toBeCloseTo(12, 0);
  });
  const words = within(notice).getByText(/^Unable to connect/);
  expect(words.getBoundingClientRect().top).toBeGreaterThanOrEqual(height());
}

/**
 * On a phone with two failed saves, the back toast peeks above the front one and the notice's strip
 * shows above both. When they close, the notice goes back to the bottom.
 */
export const StripAboveTwoToastsOnPhones: Story = {
  render: () => <WithFailedSave saves={["Trip plan", "Packing list"]} />,
  globals: { viewport: { value: "phone" } },
  play: async () => {
    const body = within(document.body);
    const front = await body.findByRole("dialog", { name: "Unable to save “Packing list”" });
    const back = await body.findByRole("dialog", { name: "Unable to save “Trip plan”" });
    const notice = body.getByRole("status");
    const highest = () =>
      Math.min(front.getBoundingClientRect().top, back.getBoundingClientRect().top);
    await stripAbove(notice, highest);
    toast.close();
    await waitFor(() => {
      expect(body.queryByRole("dialog")).not.toBeInTheDocument();
      expect(window.innerHeight - notice.getBoundingClientRect().bottom).toBeCloseTo(16, 0);
    });
  },
};

/**
 * With motion allowed on a wide screen, the notice appears in place at the bottom center, on every
 * frame from the first, so it never slides in from the side. The test checks its center, not its
 * left edge, because its width can change as the font loads.
 */
export const AppearsInPlaceOnWideScreens: Story = {
  tags: ["motion"],
  globals: { viewport: { value: "tablet" } },
  beforeEach: () => apiConnection.report("live"),
  play: async ({ canvasElement }) => {
    const notice = within(canvasElement).getByRole("status");
    apiConnection.report("unreachable");
    await waitFor(() => expect(notice).toHaveTextContent(/^Unable to connect/));
    const centres: number[] = [];
    const until = performance.now() + 400;
    while (performance.now() < until) {
      const box = notice.getBoundingClientRect();
      centres.push((box.left + box.right) / 2);
      await new Promise(requestAnimationFrame);
    }
    for (const centre of centres) expect(centre).toBeCloseTo(window.innerWidth / 2, 0);
  },
};
