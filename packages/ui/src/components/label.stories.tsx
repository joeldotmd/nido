import type { Meta, StoryObj } from "@storybook/react-vite";
import { Input } from "./input";
import { Label } from "./label";

const meta = {
  title: "UI/Label",
  tags: ["autodocs"],
  component: Label,
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          "Associates an accessible field name with an input using htmlFor/id. Not a heading component. The linked input owns its validation, focus and disabled behavior.",
      },
    },
  },
  args: { children: "Workspace name" },
} satisfies Meta<typeof Label>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const WithControl: Story = {
  render: () => (
    <div className="w-[320px] space-y-2">
      <Label htmlFor="label-control">Workspace name</Label>
      <Input id="label-control" defaultValue="Personal" />
    </div>
  ),
};

export const RequiredField: Story = {
  render: () => (
    <div className="w-[320px] space-y-2">
      <Label htmlFor="required-field">Project name *</Label>
      <Input id="required-field" required placeholder="Required" />
    </div>
  ),
};
