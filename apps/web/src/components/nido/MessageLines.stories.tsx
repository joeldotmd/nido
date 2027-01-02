import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect } from "react";
import { expect, screen } from "storybook/test";
import { Toaster, toast } from "@nido/ui";
import { MessageLines } from "./MessageLines";

const NAME = "2027-01-15-standup-notes-with-the-design-team-and-everyone-from-support";
const PATH = `journal/${NAME}.md`;

/** Shows `title` and `details` in a notice, as the app does. */
function Notice({ title, details }: { title: string; details: string }) {
  useEffect(() => {
    toast.add({
      id: "message-lines",
      title: <MessageLines message={title} />,
      description: <MessageLines message={details} />,
      timeout: 0,
    });
  }, [title, details]);
  return <Toaster timeout={0} />;
}

const meta = {
  title: "Nido/MessageLines",
  tags: ["autodocs"],
  component: Notice,
  parameters: {
    layout: "fullscreen",
    docs: { story: { inline: false, iframeHeight: 240 } },
  },
  beforeEach: () => {
    toast.close();
  },
} satisfies Meta<typeof Notice>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Long names with a date wrap inside the notice, clear of its Close button. */
export const DatedNames: Story = {
  args: { title: `\`${PATH}\` couldn't be found here.`, details: `Page: “${NAME}”` },
  globals: { viewport: { value: "laptop" } },
  play: async () => {
    const notice = await screen.findByRole("dialog");
    await expect(notice).toHaveTextContent(PATH);
    const close = notice.querySelector("[data-slot=toast-close] svg")?.getBoundingClientRect();
    if (!close) throw new Error("The notice has no Close.");
    for (const slot of ["toast-title", "toast-description"]) {
      const part = notice.querySelector(`[data-slot=${slot}]`);
      if (part === null) throw new Error(`The notice has no ${slot}.`);
      const words = document.createRange();
      words.selectNodeContents(part);
      for (const line of words.getClientRects()) {
        const besideClose = line.top < close.bottom && line.bottom > close.top;
        await expect(line.right).toBeLessThanOrEqual(besideClose ? close.left : close.right);
      }
    }
  },
};
export const DatedNamesPhone: Story = {
  ...DatedNames,
  globals: { viewport: { value: "phone" } },
};
