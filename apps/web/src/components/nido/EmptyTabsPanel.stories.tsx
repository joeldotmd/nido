import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { Button } from "@nido/ui";
import { withWorkspace } from "../../../.storybook/story-router";
import { EmptyTabsPanel } from "./EmptyTabsPanel";
import { OpenNestButton } from "./OpenNestButton";

const meta = {
  title: "Nido/EmptyTabsPanel",
  tags: ["autodocs"],
  component: EmptyTabsPanel,
  decorators: [
    withWorkspace,
    (Story) => (
      <div className="h-[28rem]">
        <Story />
      </div>
    ),
  ],
  parameters: {
    layout: "fullscreen",
    a11y: { test: "error" },
    docs: {
      description: {
        component:
          "The tab panel while no tab is open, at `/n/<nest>/no-tabs`: after the last tab closes, or at that address with no tab saved. Its buttons sit in one centered row that wraps, stacked on a narrow panel. Reopen closed tab brings back the tabs closed last, and is disabled while nothing closed can come back. Open Nest lists the Home's Nests, as the sidebar's Nest picker does, with the open one marked; the open Nest shows its top folder in a tab. The title takes focus when the panel shows.",
      },
      story: { inline: false, height: "28rem" },
    },
  },
  args: {
    actions: (
      <>
        <Button variant="outline">Reopen closed tab</Button>
        <OpenNestButton />
      </>
    ),
  },
} satisfies Meta<typeof EmptyTabsPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("heading", { name: "No open tabs" })).toHaveFocus();
    await expect(canvas.getByText("Open an item from the sidebar.")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Open Nest" }));
    const menu = within(await within(document.body).findByRole("menu"));
    await expect(await menu.findByRole("menuitem", { name: "Personal" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    // The menu fades in.
    await waitFor(() => expect(menu.getByText("Nests")).toBeVisible());
    // Closed again, so the page's accessibility check sees it without the menu.
    await userEvent.keyboard("{Escape}");
    // It fades out too, and hides the rest of the page from screen readers until it's gone.
    await waitFor(() => expect(within(document.body).queryByRole("menu")).toBeNull());
  },
};

/** Room for more buttons: on a phone-wide panel they stack, each as wide as the others. */
export const ThreeButtonsAtPhoneWidth: Story = {
  decorators: [
    (Story) => (
      <div className="h-full w-[360px]">
        <Story />
      </div>
    ),
  ],
  args: {
    actions: (
      <>
        <Button variant="outline">Reopen closed tab</Button>
        <OpenNestButton />
        <Button variant="outline">Open folder</Button>
      </>
    ),
  },
  play: async ({ canvasElement }) => {
    const buttons = within(canvasElement).getAllByRole("button");
    await expect(buttons.map((button) => button.textContent)).toEqual([
      "Reopen closed tab",
      "Open Nest",
      "Open folder",
    ]);
    const boxes = buttons.map((button) => button.getBoundingClientRect());
    for (const [index, box] of boxes.entries()) {
      if (index === 0) continue;
      await expect(box.top).toBeGreaterThanOrEqual(boxes[index - 1]!.bottom);
      await expect(box.left).toBe(boxes[0]!.left);
      await expect(box.width).toBe(boxes[0]!.width);
    }
    await expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth);
  },
};
