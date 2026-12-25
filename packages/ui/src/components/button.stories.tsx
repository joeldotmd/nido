import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { Button } from "./button";
import { UiIcon } from "../icons/UiIcon";

const meta = {
  title: "UI/Button",
  tags: ["autodocs"],
  component: Button,
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          "Shadcn action button. Use primary for the main action, secondary/outline/ghost for lower emphasis, and destructive for dangerous actions. The destructive button is a soft red with red words (`destructive-text`). Give icon-only buttons accessible labels. The icon-control size, for viewer controls, is 32px with a mouse and 44px on touch screens.",
      },
    },
  },
  args: {
    children: "Button",
    onClick: fn(),
  },
  argTypes: {
    variant: {
      control: "select",
      options: ["default", "secondary", "outline", "ghost", "link", "destructive"],
    },
    size: {
      control: "select",
      options: ["default", "sm", "lg", "icon", "icon-sm", "icon-lg", "icon-control"],
    },
  },
} satisfies Meta<typeof Button>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Variants: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-3">
      <Button>Default</Button>
      <Button variant="secondary">Secondary</Button>
      <Button variant="outline">Outline</Button>
      <Button variant="ghost">Ghost</Button>
      <Button variant="link">Link</Button>
      <Button variant="destructive">Destructive</Button>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const primary = canvas.getByRole("button", { name: "Default" });
    const destructive = canvas.getByRole("button", { name: "Destructive" });
    const secondary = canvas.getByRole("button", { name: "Secondary" });

    // Verify actual generated CSS, not just the presence of Tailwind class names.
    // Custom `text-ui-*` font-size classes must not override the semantic colors.
    await expect(getComputedStyle(primary).color).toBe("oklch(1 0 0)");
    await expect(getComputedStyle(secondary).color).not.toBe("oklch(1 0 0)");
    // The destructive button is a soft red, with red words that stay readable in Dark.
    const red = document.createElement("span");
    red.style.color = "var(--destructive-text)";
    canvasElement.append(red);
    await expect(getComputedStyle(destructive).color).toBe(getComputedStyle(red).color);
    red.remove();
    await expect(getComputedStyle(primary).borderRadius).toBe("26px");
    await expect(getComputedStyle(destructive).borderRadius).toBe("26px");
  },
};

export const DarkVariants: Story = {
  ...Variants,
  globals: { theme: "dark" },
  // The theme class lives on the shared <html>, so an inline Docs story would darken the whole page.
  parameters: { docs: { story: { inline: false, height: "120px" } } },
};

export const Sizes: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-3">
      <Button size="sm">Small</Button>
      <Button size="default">Default</Button>
      <Button size="lg">Large</Button>
      <Button size="icon-sm" aria-label="Copy small">
        <UiIcon icon="ui.action.copy-link" />
      </Button>
      <Button size="icon" aria-label="Copy default">
        <UiIcon icon="ui.action.copy-link" />
      </Button>
      <Button size="icon-lg" aria-label="Copy large">
        <UiIcon icon="ui.action.copy-link" />
      </Button>
      <Button size="icon-control" aria-label="Copy control">
        <UiIcon icon="ui.action.copy-link" />
      </Button>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // A mouse here, so the viewer-control size is 32px.
    await expect(canvas.getByRole("button", { name: "Copy control" })).toHaveStyle({
      width: "32px",
      height: "32px",
    });
    for (const size of ["Copy small", "Copy default", "Copy large", "Copy control"]) {
      const iconButton = canvas.getByRole("button", { name: size });
      // Corners past half the size: a circle.
      await expect(getComputedStyle(iconButton).borderRadius).toBe("26px");
    }
    for (const size of ["Small", "Default", "Large"]) {
      await expect(getComputedStyle(canvas.getByRole("button", { name: size })).borderRadius).toBe(
        "26px",
      );
    }
  },
};

export const Destructive: Story = {
  args: { variant: "destructive", children: "Delete file" },
};

export const Disabled: Story = {
  args: { disabled: true },
};

/** In Dark, a disabled outline button keeps its fill, and one a caller made clear stays clear. */
export const DarkDisabledOutline: Story = {
  globals: { theme: "dark" },
  parameters: { docs: { story: { inline: false, height: "120px" } } },
  render: () => (
    <div className="flex gap-2">
      <Button variant="outline">Enabled</Button>
      <Button variant="outline" disabled>
        Filled
      </Button>
      <Button variant="outline" disabled className="bg-transparent dark:bg-transparent">
        Clear
      </Button>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const fill = (name: string) =>
      getComputedStyle(canvas.getByRole("button", { name })).backgroundColor;
    await expect(fill("Filled")).not.toBe("rgba(0, 0, 0, 0)");
    await expect(fill("Filled")).toBe(fill("Enabled"));
    await expect(fill("Clear")).toBe("rgba(0, 0, 0, 0)");
  },
};

export const Hover: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.hover(within(canvasElement).getByRole("button", { name: "Button" }));
  },
};

export const FocusVisible: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const button = canvas.getByRole("button", { name: "Button" });
    button.focus();
    await expect(button).toHaveFocus();
  },
};
