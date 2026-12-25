import type { Meta, StoryObj } from "@storybook/react-vite";
import { SourceViewer } from "./SourceViewer";

const meta = {
  title: "Nido/SourceViewer",
  component: SourceViewer,
  tags: ["autodocs"],
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "Monaco read-only editor boundary showing line numbers and syntax tokenization. It uses only the selected language grammars and editor worker in the current bundle. Use SourceMode for lazy loading/fallback and future editor capabilities.",
      },
    },
  },
  args: {
    language: "markdown",
    source: "# Roadmap\n\n- [ ] Build the desktop workspace\n- [x] Establish Storybook\n",
  },
  argTypes: {
    language: {
      control: "select",
      options: [
        "markdown",
        "typescript",
        "javascript",
        "json",
        "css",
        "html",
        "python",
        "sql",
        "shell",
        "plaintext",
      ],
    },
  },
} satisfies Meta<typeof SourceViewer>;

export default meta;
type Story = StoryObj<typeof meta>;
export const Markdown: Story = {};
export const TypeScript: Story = {
  args: {
    language: "typescript",
    source: "export function greet(name: string): string {\n  return `Hello, ${name}!`;\n}\n",
  },
};
