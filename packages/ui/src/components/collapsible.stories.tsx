import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, userEvent, within } from "storybook/test";
import { Button } from "./button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./collapsible";
import { UiIcon } from "../icons/UiIcon";

function CollapsibleExample() {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="w-72 space-y-2">
      <CollapsibleTrigger asChild>
        <Button variant="ghost" size="sm">
          <UiIcon icon={open ? "ui.tree.expanded" : "ui.tree.collapsed"} size={16} />
          Advanced options
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="text-ui-sm text-muted-foreground px-2">
        Options most people never need.
      </CollapsibleContent>
    </Collapsible>
  );
}

const meta = {
  title: "UI/Collapsible",
  tags: ["autodocs"],
  component: CollapsibleExample,
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          "Shows and hides content under a trigger (shadcn Collapsible, Base UI). The trigger gets `aria-expanded`, and `aria-controls` while open, and Enter or Space toggles it. Closed content is unmounted. There is no open or close animation, so reduced motion needs nothing extra. Nido's `SidebarEntry` and collapsible Settings sections build on it.",
      },
    },
  },
} satisfies Meta<typeof CollapsibleExample>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Toggle: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("button", { name: "Advanced options" });
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(canvas.queryByText("Options most people never need.")).toBeNull();

    await userEvent.click(trigger);
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    await expect(canvas.getByText("Options most people never need.")).toBeVisible();

    trigger.focus();
    await userEvent.keyboard("{Enter}");
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await userEvent.keyboard(" ");
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
  },
};
