import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect } from "react";
import { expect, screen } from "storybook/test";
import { Toaster, toast } from "./toast";

/** A choice toast, as one asking which of two versions to keep shows it. */
function ChoiceToast({ onChoose }: { onChoose: (label: string) => void }) {
  useEffect(() => {
    const id = toast.add({
      title: "Both versions saved",
      description: "Another device, an agent or someone else edited this block at the same time.",
      type: "choice",
      timeout: 0,
      data: {
        choices: ["Keep my edit", "Keep other edit"].map((label) => ({
          label,
          onClick: () => onChoose(label),
        })),
      },
    });
    return () => toast.close(id);
  }, [onChoose]);
  return <Toaster />;
}

const meta = {
  title: "UI/Toast/Choice",
  component: ChoiceToast,
  args: { onChoose: () => {} },
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "The buttons sit on the right, beside a single line of text or on their own row below it. Each has the same thin outline and page background so none looks like the default. The toast stays open until someone chooses an action or closes it.",
      },
    },
  },
} satisfies Meta<typeof ChoiceToast>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The color `value` (a CSS color or variable) comes to on the page. */
function colorOf(value: string): string {
  const probe = document.createElement("span");
  probe.style.backgroundColor = value;
  document.body.append(probe);
  const color = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return color;
}

/** Both buttons outlined: a thin border that shows; in light, on the page's own background. */
const outlined = (light: boolean) => async () => {
  for (const name of ["Keep my edit", "Keep other edit"]) {
    const style = getComputedStyle(await screen.findByRole("button", { name }));
    await expect(style.borderTopWidth).toBe("1px");
    await expect(style.borderTopColor).not.toBe("rgba(0, 0, 0, 0)");
    await expect(style.borderTopColor).not.toBe(style.backgroundColor);
    if (light) await expect(style.backgroundColor).toBe(colorOf("var(--background)"));
  }
};

export const Choice: Story = { play: outlined(true) };
/** In dark the buttons keep the outline button's own dark fill. */
export const ChoiceDark: Story = { play: outlined(false), globals: { theme: "dark" } };
