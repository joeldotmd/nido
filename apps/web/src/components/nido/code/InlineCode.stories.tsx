import type { Meta, StoryObj } from "@storybook/react-vite";
import { InlineCode } from "./InlineCode";

const meta = {
  title: "Nido/Code/InlineCode",
  component: InlineCode,
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component:
          "Code within a line of text, such as a command a message names or an ID. Pages' inline code has the same look. `className` adds layout, such as truncating a long ID.",
      },
    },
  },
  args: { children: "nido settings validate" },
} satisfies Meta<typeof InlineCode>;

export default meta;
type Story = StoryObj<typeof meta>;

export const InText: Story = {
  render: (args) => (
    <p>
      Run <InlineCode {...args} /> to check it.
    </p>
  ),
};
