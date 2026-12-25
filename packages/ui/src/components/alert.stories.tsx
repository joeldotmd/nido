import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { Alert, AlertDescription, AlertTitle } from "./alert";

const meta = {
  title: "UI/Alert",
  tags: ["autodocs"],
  component: Alert,
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          'A message next to the controls it is about, with `role="alert"` so screen readers announce it when it appears. `destructive` is for a save that failed or a control that is blocked. `warning` is for a state that needs attention but where nothing failed, such as settings that are not live. Point the controls at it with `aria-describedby`. It is a panel, so its corners use the panel radius (`rounded-surface`, as Card, Dialog and Tooltip), not the button one.',
      },
    },
  },
  args: { className: "w-[360px]" },
} satisfies Meta<typeof Alert>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: (args) => (
    <Alert {...args}>
      <AlertTitle>Settings moved</AlertTitle>
      <AlertDescription>Your settings now live in settings.json.</AlertDescription>
    </Alert>
  ),
  play: async ({ canvasElement }) => {
    const alert = within(canvasElement).getByRole("alert");
    await expect(alert).toHaveTextContent("Settings moved");
    // Rounded like a notice, not like a button.
    const panel = document.createElement("div");
    panel.className = "rounded-notice";
    canvasElement.append(panel);
    await expect(getComputedStyle(alert).borderRadius).toBe(getComputedStyle(panel).borderRadius);
    panel.remove();
  },
};

export const Destructive: Story = {
  args: { variant: "destructive" },
  render: (args) => (
    <Alert {...args}>
      <AlertDescription>Unable to connect to the server. Nothing was saved.</AlertDescription>
    </Alert>
  ),
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("alert")).toHaveTextContent(
      "Unable to connect to the server. Nothing was saved.",
    );
  },
};

export const Warning: Story = {
  args: { variant: "warning" },
  render: (args) => (
    <Alert {...args}>
      <AlertDescription>Unable to connect to the server. Using default settings.</AlertDescription>
    </Alert>
  ),
  play: async ({ canvasElement }) => {
    const alert = within(canvasElement).getByRole("alert");
    await expect(alert).toHaveTextContent(
      "Unable to connect to the server. Using default settings.",
    );
    // The warning tokens, with the same corners as every Alert.
    const reference = document.createElement("div");
    reference.className = "bg-status-warning rounded-notice";
    canvasElement.append(reference);
    await expect(getComputedStyle(alert).backgroundColor).toBe(
      getComputedStyle(reference).backgroundColor,
    );
    await expect(getComputedStyle(alert).borderRadius).toBe(
      getComputedStyle(reference).borderRadius,
    );
    reference.remove();
  },
};
