import type { ApiErrorBody } from "@nido/core/content-contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useQueryClient } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { useEffect, type ReactNode } from "react";
import { expect, within } from "storybook/test";
import { demoAnswers } from "@/demo/demo-answers";
import { demoNestParam, NidoAppStory } from "../../../../.storybook/story-router";

const path = "projects/general-project";
const id = demoAnswers.byPath[path]!.id!;

/** Whether the Page's file is gone yet. Each story starts with it there. */
const file = { gone: false };

/** Once the Page is read, its file goes, and the open item is read again: it isn't found. */
function RemovedOnceRead({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  useEffect(() => {
    const cache = queryClient.getQueryCache();
    const stop = cache.subscribe((event) => {
      const [, , part] = event.query.queryKey;
      if (file.gone || part !== "document" || event.query.state.status !== "success") return;
      file.gone = true;
      void queryClient.invalidateQueries({ queryKey: ["item"] });
    });
    return stop;
  }, [queryClient]);
  return children;
}

const meta = {
  title: "Nido/DeletedPageView",
  tags: ["autodocs"],
  component: NidoAppStory,
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "A Page whose file was deleted outside Nido while it was open, in the whole app: as the editor last had it, read-only, under the red bar with Restore. The Page bar keeps only the breadcrumb.",
      },
      story: { inline: false, height: "40rem" },
    },
    demoHandlers: [
      http.get(`/v1/items/${id}`, () =>
        file.gone
          ? HttpResponse.json<ApiErrorBody>(
              {
                error: {
                  code: "item-not-found",
                  nestId: demoAnswers.nest.id,
                  lastKnownPath: path,
                  nearestExistingParent: "projects",
                },
              },
              { status: 404 },
            )
          : undefined,
      ),
    ],
  },
  decorators: [
    (Story) => (
      <RemovedOnceRead>
        <Story />
      </RemovedOnceRead>
    ),
  ],
  args: { address: `/n/${demoNestParam}/open?path=${encodeURIComponent(path)}` },
  beforeEach: () => {
    file.gone = false;
    localStorage.removeItem(`nido.openFolders.${demoAnswers.nest.id}`);
  },
} satisfies Meta<typeof NidoAppStory>;

export default meta;
type Story = StoryObj<typeof meta>;

const loaded = { timeout: 10_000 };
const dark = { globals: { theme: "dark" } };
const phone = { globals: { viewport: { value: "phone" } } };

/** Card 35: the Page stays, under the bar that says it was deleted, with Restore only. */
export const Page: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const bar = await canvas.findByRole("status", { name: "Trash" }, loaded);
    await expect(bar).toHaveTextContent("This item was deleted.");
    await expect(within(bar).getByRole("button", { name: "Restore" })).toBeVisible();
    await expect(await canvas.findByRole("heading", { name: "Overview" }, loaded)).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "More actions" })).toBeNull();
  },
};
export const PageDark: Story = { ...Page, ...dark };
export const PagePhone: Story = { ...Page, ...phone };
export const PagePhoneDark: Story = { ...Page, globals: { ...phone.globals, theme: "dark" } };

/** A Page this window never loaded has nothing to keep: it gets the deleted-item page. */
export const NeverLoaded: Story = {
  beforeEach: () => {
    file.gone = true;
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("heading", { name: "Not found" }, loaded)).toBeVisible();
    await expect(canvas.queryByRole("status", { name: "Trash" })).toBeNull();
  },
};
export const NeverLoadedDark: Story = { ...NeverLoaded, ...dark };
