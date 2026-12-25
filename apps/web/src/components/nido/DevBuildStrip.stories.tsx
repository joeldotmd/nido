import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { DevBuildStrip } from "./DevBuildStrip";

const folder = "/home/owner/nido/.worktrees/editor";
const homePath = "/home/owner/nido-home";

const meta = {
  title: "Nido/DevBuildStrip",
  tags: ["autodocs"],
  component: DevBuildStrip,
  args: { checkout: folder, homePath },
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "Across the top of every page while the API runs from a checkout (a dev build): the checkout's folder and the Home it uses, the same sentence `nido web` prints. It also puts \"dev\" in front of the tab's title. Pages that fill the screen use `h-app` or `min-h-app`, which leave room for it however many lines it wraps to. `GET /v1/home` names a checkout only for a dev build, so an installed copy never draws it.",
      },
    },
  },
} satisfies Meta<typeof DevBuildStrip>;

export default meta;
type Story = StoryObj<typeof meta>;

async function expectSentence(canvasElement: HTMLElement) {
  const sentence = within(canvasElement).getByText(/^Dev build from/);
  await expect(sentence).toHaveTextContent(`Dev build from ${folder}. Using Home at ${homePath}.`);
  // Both paths show as code.
  await expect([...sentence.querySelectorAll("code")].map((code) => code.textContent)).toEqual([
    folder,
    homePath,
  ]);
  await expect(document.title).toMatch(/^dev · /);
  return sentence;
}

export const DevBuild: Story = {
  play: async ({ canvasElement }) => {
    const sentence = await expectSentence(canvasElement);
    // Pages below it get the rest of the screen.
    const strip = sentence.parentElement!;
    await expect(
      getComputedStyle(document.documentElement).getPropertyValue("--nido-dev-strip-height"),
    ).toBe(`${strip.getBoundingClientRect().height}px`);
  },
};

/** On a dark theme it keeps the warning colors of that theme. */
export const Dark: Story = {
  globals: { theme: "dark" },
  // The theme class lives on the shared <html>, so an inline Docs story would darken the whole page.
  parameters: { docs: { story: { inline: false, height: "80px" } } },
  play: async ({ canvasElement }) => {
    await expectSentence(canvasElement);
  },
};

/** On a phone the paths wrap, and the strip grows to fit them. */
export const Phone: Story = {
  decorators: [
    (Story) => (
      <div className="w-[390px]">
        <Story />
      </div>
    ),
  ],
  play: async ({ canvasElement }) => {
    const sentence = await expectSentence(canvasElement);
    await expect(sentence.scrollWidth).toBeLessThanOrEqual(sentence.clientWidth);
    await expect(sentence.getBoundingClientRect().height).toBeGreaterThan(30);
  },
};
