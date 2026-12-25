import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import { LayoutToggle, type LayoutToggleOption } from "./LayoutToggle";
import type { LayoutMode } from "./workspace-types";

const options = [
  { value: "grid", label: "Grid", icon: "ui.layout.grid" },
  { value: "list", label: "List", icon: "ui.layout.list" },
] as const satisfies readonly LayoutToggleOption<LayoutMode>[];

function StatefulLayoutToggle({ initialValue }: { initialValue: LayoutMode }) {
  const [value, setValue] = useState<LayoutMode>(initialValue);
  return <LayoutToggle<LayoutMode> value={value} options={options} onChange={setValue} />;
}

function LayoutToggleStory({
  value,
  onChange,
}: {
  value: LayoutMode;
  onChange(value: LayoutMode): void;
}) {
  return <LayoutToggle<LayoutMode> value={value} options={options} onChange={onChange} />;
}

const meta = {
  title: "Nido/LayoutToggle",
  tags: ["autodocs"],
  component: LayoutToggleStory,
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          "Reusable mutually exclusive layouts such as Grid and List. Each icon-only option has an accessible name and aria-pressed reflects the selected layout.",
      },
    },
  },
  args: {
    value: "grid",
    onChange: fn(),
  },
} satisfies Meta<typeof LayoutToggleStory>;

export default meta;
type Story = StoryObj<typeof meta>;

export const GridSelected: Story = {
  render: () => <StatefulLayoutToggle initialValue="grid" />,
};

export const ListSelected: Story = {
  render: () => <StatefulLayoutToggle initialValue="list" />,
};

export const Interactive: Story = {
  render: () => <StatefulLayoutToggle initialValue="grid" />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "List" }));
    await expect(canvas.getByRole("button", { name: "List" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  },
};
