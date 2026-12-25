import type { SettingsSnapshot } from "@nido/core/settings-contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { expect, fn, userEvent, within } from "storybook/test";
import { demoAnswers } from "@/demo/demo-answers";
import { SettingsContext } from "@/settings/settings-context";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";
import { demoItem } from "../../../.storybook/demo-items";
import { withWorkspace } from "../../../.storybook/story-router";
import { PageMode } from "./PageMode";

/** Settings that ask before opening a Page with more than 10 blocks. */
const askAboveTen: SettingsSnapshot = {
  status: "ok",
  revision: "0".repeat(64),
  client: null,
  values: { ...DEFAULT_SETTING_VALUES, "pages.warnAboveBlocks": 10 },
  sources: { ...DEFAULT_SETTING_SOURCES, "pages.warnAboveBlocks": "file" },
  issues: [],
};

const meta = {
  title: "Nido/PageMode",
  component: PageMode,
  tags: ["autodocs"],
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "A demo Nest Page in Tiptap, under its title, read-only for now: a Nido Page's `title:`, or one made from its name. A plain Markdown file has no title and starts with its own text, its name being in the tab and the breadcrumb. Paragraphs, headings, lists, quotes, code, and callouts' titles and bodies can be typed in and save themselves (the demo stores nothing); a callout's label opens a menu of its kinds. Code shows in plain DOM blocks (`CodeView`), colorized once Monaco loads. A colon fence named after a callout kind (`:::{note}`) is a callout; any other name shows as a plain block with its name as the label. HTML, footnotes, fences whose body is code or data and fences left open show as their source, typed in as plain text under a label naming their kind. Metadata that can't be read gets a notice above the body. Links to items open them, and broken links say why. A Page above the `pages.warnAboveBlocks` setting first offers Open anyway or Open in Source mode. These stories also cover PageEditor, which draws the Page.",
      },
      story: { inline: false, height: "40rem" },
    },
  },
  decorators: [withWorkspace],
  args: {
    item: demoItem("resources/syntax-tour"),
    title: "syntax-tour",
    onModeChange: fn(),
  },
} satisfies Meta<typeof PageMode>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Every kind of block and link the demo Nest's Pages use. */
export const SyntaxTour: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // Its title, made from its name, then its own heading.
    await expect(canvas.getByRole("heading", { level: 1, name: "Syntax Tour" })).toHaveClass(
      "nido-page-title",
    );
    await expect(await canvas.findAllByText("HTML")).not.toHaveLength(0);
    await expect(canvas.getByText("A colon fence.").closest("aside")).toHaveTextContent("Note");
    await expect(canvas.getByText("Pancakes").closest("aside")).toHaveClass("nido-fence-plain");
  },
};

/** A Page whose `nido:` block has an ID that isn't valid: a notice, then its body. */
export const BrokenMetadata: Story = {
  args: { item: demoItem("resources/broken-metadata"), title: "broken-metadata" },
  parameters: {
    // The demo's broken Page is empty, so it gets the syntax tour's first paragraph as a body.
    demoHandlers: [
      http.get("/v1/nests/:nestId/items/document", () => {
        const broken = demoAnswers.documents["resources/broken-metadata"];
        const tour = demoAnswers.documents["resources/syntax-tour"];
        if (!broken || !tour) throw new Error("No broken Page or syntax tour.");
        return HttpResponse.json({ ...broken, text: tour.text, blocks: tour.blocks.slice(0, 1) });
      }),
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByText("Unable to read this Page's metadata: its ID isn't valid."),
    ).toBeInTheDocument();
    await expect(canvas.getByRole("heading", { level: 1, name: "Broken Metadata" })).toHaveClass(
      "nido-page-title",
    );
    await expect(await canvas.findByText(/^A paragraph with/)).toBeVisible();
  },
};

export const ProjectPage: Story = {
  args: { item: demoItem("projects/general-project"), title: "general-project" },
};

/** A plain Markdown file: no title, it starts with its own text. */
export const StandaloneMarkdown: Story = {
  args: { item: demoItem("inbox/quick-note.md"), title: "quick-note.md" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("A note without frontmatter.")).toBeVisible();
    await expect(canvasElement.querySelector(".nido-page-title")).toBeNull();
  },
};

/** Above `pages.warnAboveBlocks`, set to 10 here, the Page waits for Open anyway or Open in Source mode. */
export const VeryLarge: Story = {
  decorators: [
    (Story) => (
      <SettingsContext.Provider value={{ connection: "live", snapshot: askAboveTen, ready: true }}>
        <Story />
      </SettingsContext.Provider>
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByText(
        /^This Page has \d+ blocks, over the warning limit \(10\)\. Opening it may be slow\.$/,
      ),
    ).toBeInTheDocument();
  },
};

/** Open in Source mode asks for Source mode; Open anyway shows the Page. */
export const VeryLargeOpened: Story = {
  decorators: VeryLarge.decorators,
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "Open in Source mode" }));
    await expect(args.onModeChange).toHaveBeenCalledWith("source");
    await userEvent.click(canvas.getByRole("button", { name: "Open anyway" }));
    await expect(await canvas.findAllByText("HTML")).not.toHaveLength(0);
  },
};

export const Loading: Story = {
  parameters: { demoState: "slow" },
  play: async ({ canvasElement }) => {
    // Placeholders in the mode's own layout; the item page around it says it's loading.
    await expect(
      canvasElement.querySelectorAll('[data-slot="text-skeleton"]').length,
    ).toBeGreaterThan(0);
    await expect(within(canvasElement).queryByRole("status")).toBeNull();
  },
};

export const Failing: Story = {
  parameters: { demoState: "error" },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole("alert")).toHaveTextContent(
      "Unable to load this Page.",
    );
  },
};
