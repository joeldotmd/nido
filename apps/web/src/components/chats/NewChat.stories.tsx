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
          "Choose New chat in the Chats list to open a new tab. In the installed app, press Ctrl+N or ⌘N on a Mac. The folder chip shows the folder open in the Explorer or the folder from the newest chat. If neither is available, choose a folder before sending. Open the agent chip to pick an agent and model or reuse a recent choice. When the agent lists models, you can also open the same menu from the expanded message box. Once the agent lists its modes, use the mode button in the expanded box to choose a permission mode. The page address keeps your choices across tab switches. Approval for Bypass permissions stays in memory until you start the chat, so reloading before you send means you need to approve it again. The first message starts the chat in this tab, and its first line becomes the title. On desktop, the controls sit in the center of the page. On phones, the message box sits at the bottom.",
      },
    },
  },
  args: {
    inFolder: null,
    chosenFolder: null,
    chosenAgent: null,
    chosenModel: null,
    chosenEffort: null,
    chosenMode: null,
  },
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
