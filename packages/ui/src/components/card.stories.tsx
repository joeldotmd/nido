import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { Button } from "./button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "./card";

const meta = {
  title: "UI/Card",
  tags: ["autodocs"],
  component: Card,
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          "Composable shadcn Card with Header, Title, Description, Action, Content and Footer. Use for grouped information rather than wrapping every browser view in a card. Child controls remain independently focusable.",
      },
    },
  },
} satisfies Meta<typeof Card>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => (
    <Card className="w-[380px]">
      <CardHeader>
        <CardTitle>Workspace settings</CardTitle>
        <CardDescription>Configure how this workspace behaves.</CardDescription>
        <CardAction>
          <Button size="sm" variant="outline">
            Edit
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="text-ui-sm">Card content uses the production primitive.</CardContent>
      <CardFooter className="gap-2 border-t">
        <Button size="sm">Save</Button>
        <Button size="sm" variant="ghost">
          Cancel
        </Button>
      </CardFooter>
    </Card>
  ),
  play: async ({ canvasElement }) => {
    const card = canvasElement.querySelector<HTMLElement>('[data-slot="card"]');
    await expect(card).not.toBeNull();
    await expect(getComputedStyle(card!).borderRadius).toBe("26px");
  },
};

export const Minimal: Story = {
  render: () => (
    <Card className="w-[340px]">
      <CardHeader>
        <CardTitle>Recent content</CardTitle>
        <CardDescription>Last opened in this workspace.</CardDescription>
      </CardHeader>
      <CardContent className="text-ui-sm">Roadmap · Product notes · API contract</CardContent>
    </Card>
  ),
};
