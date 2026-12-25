import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, screen } from "storybook/test";
import { demoNestParam, NidoAppStory } from "../../../.storybook/story-router";
import { NewChat } from "./NewChat";

const meta = {
  title: "Chats/NewChat",
  tags: ["autodocs"],
  component: NewChat,
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          'A new chat, in a tab of its own, which New chat in the Chats list (or Ctrl+N, ⌘N on a Mac, in the installed app window) opens: Nido\'s logo over "What are we working on?", then the folder and agent chips and the box. The folder starts as the one the Explorer had open, else the newest chat\'s; with neither, the chip reads "Choose folder" and Send stays off. The first message makes the chat, titled by its first line, and the tab becomes the chat\'s. On a computer it all sits in the middle; on a phone the box is at the bottom.',
      },
    },
  },
  args: { inFolder: null, chosenFolder: null, chosenAgent: null },
  render: ({ inFolder }) => (
    <NidoAppStory
      address={`/n/${demoNestParam}/chats/new${inFolder === null ? "" : `?in=${inFolder}`}`}
    />
  ),
} satisfies Meta<typeof NewChat>;

export default meta;

/** The whole app loads first, which takes a while under load. */
const loaded = { timeout: 15_000 };
type Story = StoryObj<typeof meta>;

/** Opened with no folder in the Explorer: the newest chat's folder. */
export const Default: Story = {
  play: async () => {
    await expect(
      await screen.findByRole("heading", { level: 1, name: "What are we working on?" }, loaded),
    ).toBeInTheDocument();
    await expect(
      await screen.findByRole(
        "button",
        { name: "Folder: ~/nido/nests/personal/projects/software-project" },
        loaded,
      ),
    ).toHaveTextContent("software-project");
    await expect(
      await screen.findByRole("textbox", { name: "Message Fake agent" }, loaded),
    ).toBeInTheDocument();
  },
};

/** Opened from the Explorer's `resources` folder. */
export const InExplorerFolder: Story = {
  args: { inFolder: "resources" },
  play: async () => {
    await expect(
      await screen.findByRole(
        "button",
        { name: "Folder: ~/nido/nests/personal/resources" },
        loaded,
      ),
    ).toHaveTextContent("resources");
  },
};
