import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, screen, waitFor } from "storybook/test";
import { Button } from "@nido/ui";
import { InfoTooltip } from "./InfoTooltip";

const meta = {
  title: "Nido/InfoTooltip",
  component: InfoTooltip,
  tags: ["autodocs"],
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          "Nido's labeled help tooltip built on the shared Base UI primitive. Use short labels and optional supporting descriptions for toolbar actions. A shortcut, when given, shows after the label. The child should normally be the actual focusable trigger; wrapTrigger supports disabled buttons. Do not put essential information only in the tooltip.",
      },
    },
  },
  args: {
    label: "History",
    description: "View content history and versions.",
    children: <Button variant="outline">History</Button>,
  },
} satisfies Meta<typeof InfoTooltip>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const LabelOnly: Story = { args: { description: undefined } };
export const WithDescription: Story = { args: { open: true } };
export const WithShortcut: Story = {
  args: {
    open: true,
    label: "Maximize",
    description: "Fill the window with this panel.",
    shortcut: "Ctrl+\\",
    children: <Button variant="outline">Maximize</Button>,
  },
};
export const ShortcutWithoutDescription: Story = {
  args: {
    open: true,
    label: "Maximize",
    description: undefined,
    shortcut: "Ctrl+\\",
    children: <Button variant="outline">Maximize</Button>,
  },
  play: async () => {
    const tooltip = await screen.findByRole("tooltip");
    await waitFor(() => expect(tooltip).toHaveTextContent("MaximizeCtrl+\\"));
  },
};
export const DisabledTrigger: Story = {
  args: {
    label: "Share",
    description: "Sharing is planned but not enabled yet.",
    wrapTrigger: true,
    children: <Button disabled>Share</Button>,
  },
};
