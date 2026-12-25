import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { expect, userEvent, within } from "storybook/test";
import { withWorkspace } from "../../../.storybook/story-router";
import { PagesView } from "./PagesView";

const meta = {
  title: "Nido/PagesView",
  component: PagesView,
  tags: ["autodocs"],
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "The Pages context's home view: the demo Nest's Pages, grouped by the folder they're in, each group in a ContentsTable without the Type column. Its floating + offers New page, which makes an Untitled Page at the Nest's top at once and opens it.",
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
} satisfies Meta<typeof PagesView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("heading", { level: 1, name: "Pages" })).toBeVisible();
    const inbox = await canvas.findByRole("region", { name: "inbox" });
    await expect(within(inbox).getByRole("heading", { level: 2 })).toHaveTextContent("inbox");
    // A plain Markdown file by its file name, a Nido Page by its title.
    await expect(within(inbox).getByRole("link", { name: "quick-note.md" })).toBeVisible();
    const areas = canvas.getByRole("region", { name: "areas" });
    await expect(within(areas).getByRole("link", { name: "Health" })).toBeVisible();
  },
};

/** + opens a menu with New page only, also on a phone. */
export const AddNewPage: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole("button", { name: "Add" }));
    const menu = await within(document.body).findByRole("menu");
    await expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((row) => row.textContent),
    ).toEqual(["New page"]);
  },
};
export const AddNewPageDark: Story = { ...AddNewPage, globals: { theme: "dark" } };
export const AddNewPagePhone: Story = {
  ...AddNewPage,
  globals: { viewport: { value: "phone" } },
};
export const AddNewPagePhoneDark: Story = {
  ...AddNewPage,
  globals: { viewport: { value: "phone" }, theme: "dark" },
};

export const Loading: Story = {
  parameters: { demoState: "slow" },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("status")).toHaveAccessibleName("Loading Pages");
  },
};

export const Failing: Story = {
  parameters: { demoState: "error" },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole("alert")).toHaveTextContent(
      "Unable to load this list of Pages.",
    );
  },
};

export const NoPages: Story = {
  parameters: {
    demoHandlers: [http.get("/v1/nests/:nestId/pages", () => HttpResponse.json({ groups: [] }))],
  },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText("No Pages yet")).toBeVisible();
  },
};
