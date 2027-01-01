import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fireEvent, fn, userEvent, waitFor, within } from "storybook/test";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "./context-menu";
import { Button } from "./button";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./dropdown-menu";

function TooltipExample() {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="outline">Hover or focus</Button>
      </TooltipTrigger>
      <TooltipContent>Opens the current item in a new view.</TooltipContent>
    </Tooltip>
  );
}

const meta = {
  title: "UI/Tooltip",
  tags: ["autodocs"],
  component: TooltipExample,
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          "Hover, focus with the keyboard, or press and hold on a touch screen to see a short hint. Keep essential information visible outside the tooltip. Nido's `InfoTooltip` uses this component to show a label and description.",
      },
    },
  },
} satisfies Meta<typeof TooltipExample>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Hover: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.hover(within(canvasElement).getByRole("button", { name: "Hover or focus" }));
  },
};

export const Focus: Story = {
  play: async ({ canvasElement }) => {
    within(canvasElement).getByRole("button", { name: "Hover or focus" }).focus();
  },
};

// Runs with animations on: the menu opens while the tooltip goes, and Escape still closes the
// menu. The 5s ceiling only catches a menu that never closes.
export const MenuFromItsTrigger: Story = {
  tags: ["motion"],
  render: () => (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button variant="outline">Actions</Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>Show actions.</TooltipContent>
      </Tooltip>
      <DropdownMenuContent>
        <DropdownMenuItem>Rename</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ),
  play: async ({ canvasElement }) => {
    const body = within(document.body);
    const trigger = within(canvasElement).getByRole("button", { name: "Actions" });
    // Focus shows the tooltip, as when focus comes back to the trigger.
    trigger.focus();
    await body.findByRole("tooltip");
    await userEvent.click(trigger);
    await body.findByRole("menu");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(body.queryByRole("menu")).not.toBeInTheDocument(), {
      timeout: 5000,
    });
  },
};

const pressed = fn();
/** Longer than the 500ms hold. */
const pastTheHold = () => new Promise((resolve) => setTimeout(resolve, 700));
const touch = (x = 0, y = 0) => ({ pointerType: "touch", clientX: x, clientY: y });

/** Press and hold to see the name without activating the button. Press anywhere to dismiss the tooltip. */
export const PressAndHold: Story = {
  render: () => (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="outline" onClick={pressed}>
          Hold
        </Button>
      </TooltipTrigger>
      <TooltipContent>The name</TooltipContent>
    </Tooltip>
  ),
  play: async ({ canvasElement }) => {
    pressed.mockClear();
    const body = within(document.body);
    const trigger = within(canvasElement).getByRole("button", { name: "Hold" });
    fireEvent.pointerDown(trigger, touch());
    await body.findByRole("tooltip");
    fireEvent.pointerUp(trigger, touch());
    // The browser sends a click after a touch unless we cancel `touchend`.
    await expect(fireEvent.touchEnd(trigger)).toBe(false);
    fireEvent.click(trigger, { detail: 1 });
    await expect(pressed).not.toHaveBeenCalled();
    await waitFor(() => expect(body.getByRole("tooltip")).toBeVisible());
    fireEvent.pointerDown(document.body, touch());
    await waitFor(() => expect(body.queryByRole("tooltip")).toBeNull());

    // A tap still presses the button.
    fireEvent.pointerDown(trigger, touch());
    fireEvent.pointerUp(trigger, touch());
    await expect(fireEvent.touchEnd(trigger)).toBe(true);
    fireEvent.click(trigger, { detail: 1 });
    await expect(pressed).toHaveBeenCalledOnce();
  },
};

const followed = fn((event: React.MouseEvent) => event.preventDefault());

/** Press and hold a link to see its name in a tooltip without opening the link. */
export const PressAndHoldLink: Story = {
  render: () => (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="outline" asChild>
          <a href="#file" onClick={followed}>
            Download
          </a>
        </Button>
      </TooltipTrigger>
      <TooltipContent>The name</TooltipContent>
    </Tooltip>
  ),
  play: async ({ canvasElement }) => {
    followed.mockClear();
    const body = within(document.body);
    const link = within(canvasElement).getByRole("link", { name: "Download" });
    fireEvent.pointerDown(link, touch());
    // The browser's link menu would cover the tooltip.
    await expect(fireEvent.contextMenu(link)).toBe(false);
    await body.findByRole("tooltip");
    fireEvent.pointerUp(link, touch());
    await expect(fireEvent.touchEnd(link)).toBe(false);
    fireEvent.click(link, { detail: 1 });
    await expect(followed).not.toHaveBeenCalled();
    fireEvent.pointerDown(document.body, touch());
    await waitFor(() => expect(body.queryByRole("tooltip")).toBeNull());

    // A tap still follows the link.
    fireEvent.pointerDown(link, touch());
    fireEvent.pointerUp(link, touch());
    fireEvent.click(link, { detail: 1 });
    await expect(followed).toHaveBeenCalledOnce();
  },
};

/** With `tapOpens`, tapping File opens the tooltip. Tapping or holding Remove still activates it. */
export const TapOpens: Story = {
  render: () => (
    <Tooltip>
      <TooltipTrigger asChild tapOpens>
        <div role="group" aria-label="File" tabIndex={0} className="flex gap-2 border p-4">
          File
          <Button size="sm" onClick={pressed}>
            Remove
          </Button>
        </div>
      </TooltipTrigger>
      <TooltipContent>The reason</TooltipContent>
    </Tooltip>
  ),
  play: async ({ canvasElement }) => {
    pressed.mockClear();
    const body = within(document.body);
    const file = within(canvasElement).getByRole("group", { name: "File" });
    fireEvent.pointerDown(file, touch(10, 10));
    fireEvent.pointerUp(file, touch(10, 10));
    await expect(fireEvent.touchEnd(file)).toBe(false);
    await waitFor(() => expect(body.getByRole("tooltip")).toBeVisible());
    fireEvent.pointerDown(document.body, touch());
    await waitFor(() => expect(body.queryByRole("tooltip")).toBeNull());

    // A second tap on the file closes its tooltip.
    const tap = () => {
      fireEvent.pointerDown(file, touch(10, 10));
      fireEvent.pointerUp(file, touch(10, 10));
    };
    tap();
    await body.findByRole("tooltip");
    tap();
    await waitFor(() => expect(body.queryByRole("tooltip")).toBeNull());

    const remove = within(file).getByRole("button", { name: "Remove" });
    fireEvent.pointerDown(remove, touch(10, 10));
    fireEvent.pointerUp(remove, touch(10, 10));
    await expect(fireEvent.touchEnd(remove)).toBe(true);
    fireEvent.click(remove, { detail: 1 });
    await expect(pressed).toHaveBeenCalledOnce();

    // Holding Remove also activates it.
    fireEvent.pointerDown(remove, touch(10, 10));
    await pastTheHold();
    fireEvent.pointerUp(remove, touch(10, 10));
    await expect(fireEvent.touchEnd(remove)).toBe(true);
    fireEvent.click(remove, { detail: 1 });
    await expect(pressed).toHaveBeenCalledTimes(2);
    await expect(body.queryByRole("tooltip")).toBeNull();

    // Scrolling isn't a tap.
    fireEvent.pointerDown(file, touch(10, 10));
    fireEvent.pointerMove(file, touch(40, 10));
    fireEvent.pointerUp(file, touch(40, 10));
    await expect(body.queryByRole("tooltip")).toBeNull();
  },
};

/** Scrolling prevents the tooltip from opening whether the pointer moves or the browser cancels the press. */
export const NoTooltipWhileScrolling: Story = {
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole("button", { name: "Hover or focus" });
    fireEvent.pointerDown(trigger, touch(10, 10));
    fireEvent.pointerMove(trigger, touch(10, 40));
    await pastTheHold();
    await expect(within(document.body).queryByRole("tooltip")).toBeNull();
    fireEvent.pointerDown(trigger, touch(10, 10));
    fireEvent.pointerCancel(trigger, touch(10, 10));
    await pastTheHold();
    await expect(within(document.body).queryByRole("tooltip")).toBeNull();
  },
};

/** Pressing and holding inside a context menu trigger opens only the menu. */
export const MenuTakesTheHold: Story = {
  render: () => (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div className="p-6">
          <TooltipExample />
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem>Rename</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  ),
  play: async ({ canvasElement }) => {
    const body = within(document.body);
    fireEvent.pointerDown(within(canvasElement).getByRole("button"), touch(20, 20));
    await body.findByRole("menu", {}, { timeout: 3000 });
    await expect(body.queryByRole("tooltip")).toBeNull();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(body.queryByRole("menu")).toBeNull());
  },
};
