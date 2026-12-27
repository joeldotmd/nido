import type { PageBlock } from "@nido/core/content-contract";
import type { CollectionView } from "@nido/core/fields-contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { delay, http, HttpResponse } from "msw";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { demoAnswers } from "@/demo/demo-answers";
import { FIELDS, runOf, TASKS } from "../../../../.storybook/demo-collection";
import { demoItem } from "../../../../.storybook/demo-items";
import { withWorkspace } from "../../../../.storybook/story-router";
import { StoryScroll } from "../../../../.storybook/story-scroll";
import { CollectionMode } from "./CollectionMode";

const item = { ...demoItem("resources/manual-page"), title: "Tasks" };
const blank = demoAnswers.documents["resources/manual-page"];
const range = { start: 0, end: 0 };
const paragraph = (key: string, value: string): PageBlock => ({
  key,
  id: null,
  range,
  byteRange: range,
  contentRange: range,
  data: { type: "paragraph", inline: [{ type: "text", value, range }] },
  children: [],
});
const text = {
  ...blank,
  blocks: [
    paragraph(
      "b1",
      "Everything for the move in January, and the errands around it. Due dates are the last day it can wait, not the day to start.",
    ),
    paragraph("b2", "Anything with no date can wait until after the move."),
  ],
};
const readText = http.get("/v1/nests/:nestId/items/document", () => HttpResponse.json(text));

const viewOf = (name: string, layout: CollectionView["layout"]): CollectionView => ({
  ...runOf(TASKS).view,
  name,
  layout,
});
const VIEWS = [
  viewOf("All tasks", "table"),
  viewOf("By status", "board"),
  viewOf("This week", "list"),
];

/** Answers each view: all the tasks, or the first two in This week. */
const readView = http.get("/v1/nests/:nestId/items/collection", ({ request }) => {
  const name = new URL(request.url).searchParams.get("view");
  const view = VIEWS.find((known) => known.name === name) ?? VIEWS[0];
  const run = runOf(view?.name === "This week" ? TASKS.slice(0, 2) : TASKS);
  return HttpResponse.json({
    ...run,
    collection: { fields: FIELDS, views: VIEWS, issues: [] },
    views: VIEWS,
    view,
  });
});

const meta = {
  title: "Nido/CollectionMode",
  tags: ["autodocs"],
  component: CollectionMode,
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "A Collection full screen: its title, its own text on one line, its views as tabs, and the shown view's items as a table. A click on the line shows all of the text, and Show less folds it. A view that can't load says so under the tabs. The arrow keys move between the tabs. A tab keeps the view it was left on.",
      },
      story: { inline: false, height: "36rem" },
    },
    demoHandlers: [readView, readText],
  },
  decorators: [withWorkspace],
  args: { item, scrollRef: { current: null }, onModeChange: fn() },
  render: (args) => (
    <StoryScroll>{(scrollRef) => <CollectionMode {...args} scrollRef={scrollRef} />}</StoryScroll>
  ),
} satisfies Meta<typeof CollectionMode>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("tab", { name: "All tasks" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(canvas.getByRole("heading", { level: 1, name: "Tasks" })).toBeVisible();
  },
};

/** Another view, picked with its tab. */
export const AnotherView: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("tab", { name: "This week" }));
    await waitFor(() =>
      expect(canvas.queryByRole("button", { name: "Title: Plan the garden" })).toBeNull(),
    );
    await expect(canvas.getByRole("button", { name: "Title: Book the movers" })).toBeVisible();
  },
};

/** All of the page's text, after a click on its line. */
export const AllOfItsText: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole("tab", { name: "All tasks" });
    const line = canvasElement.querySelector<HTMLElement>('button[aria-expanded="false"]');
    await userEvent.click(line ?? canvasElement);
    await expect(canvas.getByRole("button", { name: "Show less" })).toHaveFocus();
  },
};

/** As New collection makes it: one table, no properties, no items and no text. */
export const New: Story = {
  args: { item: { ...item, title: "Untitled" } },
  parameters: {
    demoHandlers: [
      http.get("/v1/nests/:nestId/items/document", () =>
        HttpResponse.json({ ...blank, blocks: [] }),
      ),
      http.get("/v1/nests/:nestId/items/collection", () => {
        const run = runOf([], []);
        const view = { ...run.view, name: "Table" };
        return HttpResponse.json({
          ...run,
          collection: { fields: [], views: [view], issues: [] },
          views: [view],
          view,
        });
      }),
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("tab", { name: "Table" })).toBeVisible();
    await expect(canvas.getByRole("button", { name: "New" })).toBeVisible();
  },
};

/** While the Collection is read. */
export const Loading: Story = {
  parameters: {
    demoHandlers: [http.get("/v1/nests/:nestId/items/collection", () => delay("infinite"))],
  },
};

/** If one view fails to load, the page text stays visible and the tabs still open other views. */
export const ViewCantBeRead: Story = {
  parameters: {
    demoHandlers: [
      http.get("/v1/nests/:nestId/items/collection", ({ request }) =>
        new URL(request.url).searchParams.get("view") === "By status"
          ? HttpResponse.json(
              { error: { code: "internal", message: "The disk didn't answer." } },
              { status: 500 },
            )
          : undefined,
      ),
      readView,
      readText,
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("tab", { name: "By status" }));
    await expect(
      await canvas.findByRole("button", { name: "Try again" }, { timeout: 15_000 }),
    ).toBeVisible();
    await expect(canvas.getByRole("tab", { name: "By status" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  },
};

/** The page text is still available when every view fails to load. */
export const CantBeRead: Story = {
  parameters: {
    demoHandlers: [
      http.get("/v1/nests/:nestId/items/collection", () =>
        HttpResponse.json(
          { error: { code: "internal", message: "The disk didn't answer." } },
          { status: 500 },
        ),
      ),
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("button", { name: /try again|retry/iu }, { timeout: 15_000 }),
    ).toBeVisible();
  },
};
