import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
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
          "Small supplemental help on hover or keyboard focus. Do not hide essential information only in a tooltip. Nido InfoTooltip composes this primitive for label-plus-description help.",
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
