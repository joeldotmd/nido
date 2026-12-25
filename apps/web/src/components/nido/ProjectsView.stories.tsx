import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { withWorkspace } from "../../../.storybook/story-router";
import { ProjectsView } from "./ProjectsView";

const meta = {
  title: "Nido/ProjectsView",
  component: ProjectsView,
  tags: ["autodocs"],
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "The demo Nest's Project Pages, in a ContentsTable without the Type column. Projects the hidden-file rules hide wait in a closed Hidden projects group at the bottom. These stories also cover WorkspacePage, the page frame around the table.",
      },
      story: { inline: false, height: "32rem" },
    },
  },
  decorators: [
    withWorkspace,
    (Story) => (
      <div className="bg-canvas h-dvh">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ProjectsView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // Each Project by its title.
    await expect(await canvas.findByRole("link", { name: "General Project" })).toBeVisible();
    await expect(canvas.queryByRole("link", { name: "Old Project" })).toBeNull();
  },
};

export const HiddenProjectsOpen: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "Hidden projects (1)" }));
    const hidden = await canvas.findByRole("link", { name: "Old Project" });
    await expect(hidden.closest("[data-hidden]")).not.toBeNull();
  },
};

export const Loading: Story = {
  parameters: { demoState: "slow" },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("status")).toHaveAccessibleName(
      "Loading projects",
    );
  },
};

export const Failing: Story = {
  parameters: { demoState: "error" },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole("alert")).toHaveTextContent(
      "Unable to load this list of projects.",
    );
  },
};
