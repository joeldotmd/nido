import type { SettingsSnapshot } from "@nido/core/settings-contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { demoAnswers } from "@/demo/demo-answers";
import { DataSourceProvider } from "@/api/data-source";
import { SettingsContext } from "@/settings/settings-context";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";
import { demoItem } from "../../../.storybook/demo-items";
import { withWorkspace } from "../../../.storybook/story-router";
import { PageMode } from "./PageMode";
import { isMacPlatform } from "./use-show-hidden";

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
          "Try editing a page in Tiptap. Most stories show a fixed heading. In an editable title, Enter saves and Escape restores the old title. The demo doesn’t write to disk. The stories also show plain Markdown, callouts, code, links, metadata errors, and large pages.",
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

/** Code blocks in the languages the stories below show, and one no grammar knows. */
const codeSamples = [
  [
    "ts",
    "export function greet(name: string): string {\n  // Say hello.\n  return `Hello, ${name}!`;\n}",
  ],
  [
    "py",
    'def total(prices: list[float]) -> float:\n    """Add the prices up."""\n    return sum(prices) * 1.2',
  ],
  ["sh", 'if [ -f notes.md ]; then\n  echo "Found $HOME/notes.md"\nfi'],
  ["json", '{\n  "name": "nido",\n  "private": true,\n  "version": 3\n}'],
  [
    "prisma",
    "model User {\n  id    Int    @id @default(autoincrement())\n  email String @unique\n}",
  ],
  ["klingon", "Qapla'! nuqneH?"],
] as const;

/** The syntax tour's Page, its body only the code blocks above, with the ranges a Nest gives. */
function codePage() {
  const tour = demoAnswers.documents["resources/syntax-tour"];
  if (!tour) throw new Error("No syntax tour.");
  let text = tour.text.slice(0, tour.frontmatter?.end ?? 0) + "\n";
  const blocks = codeSamples.map(([lang, code], index) => {
    const start = text.length;
    const fence = `\`\`\`${lang}\n`;
    text += `${fence}${code}\n\`\`\`\n\n`;
    const end = start + fence.length + code.length + 4;
    const range = { start, end };
    const contentRange = { start: start + fence.length, end: start + fence.length + code.length };
    return {
      key: `code-${index}`,
      id: null,
      range,
      byteRange: range,
      contentRange,
      data: { type: "code" as const, lang, text: code },
      children: [],
    };
  });
  return { ...tour, text, blocks };
}

/** The color a code block draws its first word of the `name` color in, and its plain text's. */
function colorsIn(block: Element, name: string) {
  const word = block.querySelector(`.nido-syntax-${name}`);
  const code = block.querySelector("code");
  if (!word || !code) throw new Error(`No ${name} word in the block.`);
  return { word: getComputedStyle(word).color, plain: getComputedStyle(code).color };
}

/**
 * Code blocks colored as a chat reply's code is: TypeScript, Python, Shell and JSON by their
 * grammars, Prisma by Shiki, and a language neither knows left plain.
 */
export const CodeBlocks: Story = {
  args: { title: "code-blocks" },
  parameters: {
    demoHandlers: [
      http.get("/v1/nests/:nestId/items/document", () => HttpResponse.json(codePage())),
    ],
  },
  play: async ({ canvasElement }) => {
    const blocks = () => [...canvasElement.querySelectorAll("[data-nido-code]")];
    const block = (lang: string) =>
      blocks().find((each) => each.querySelector(`pre[data-language="${lang}"]`));
    await waitFor(() => expect(blocks()).toHaveLength(codeSamples.length), { timeout: 10_000 });
    // Each grammar loads independently, so wait for each language's highlighting.
    for (const lang of ["ts", "py", "sh", "prisma"]) {
      await waitFor(
        () => expect(block(lang)?.querySelector(".nido-syntax-keyword")).not.toBeNull(),
        { timeout: 20_000 },
      );
    }
    await waitFor(
      () => expect(block("json")?.querySelector(".nido-syntax-property")).not.toBeNull(),
      { timeout: 20_000 },
    );
    // The class's `--syntax-*` variable is a real color, set apart from the plain text.
    const ts = colorsIn(block("ts")!, "keyword");
    await expect(ts.word).toMatch(/^rgb|^oklch|^color/);
    await expect(ts.word).not.toBe(ts.plain);
    // No grammar or Shiki language: plain, under the name it was written with.
    await expect(block("klingon")?.querySelector("[class^='nido-syntax-']")).toBeNull();
    await expect(block("klingon")).toHaveTextContent("klingon");
  },
};

/** When a match spans several words, the keyword `const` uses the normal text color. */
export const MatchedKeywordInCodeBlock: Story = {
  play: async ({ canvasElement }) => {
    const code = await waitFor(() => {
      const keyword = canvasElement.querySelector(".nido-syntax-keyword");
      if (!keyword) throw new Error("The code has no colors yet.");
      return keyword.closest("code")!;
    });
    await userEvent.keyboard(
      isMacPlatform() ? "{Meta>}[KeyF]{/Meta}" : "{Control>}[KeyF]{/Control}",
    );
    const field = await within(canvasElement).findByRole("textbox", { name: "Search text" });
    await userEvent.type(field, "const answer");
    await waitFor(async () => {
      const match = code.querySelector(".nido-page-match");
      await expect(match).not.toBeNull();
      const word = match?.querySelector("span") ?? match;
      await expect(word).toHaveTextContent("const");
      await expect(word).toHaveStyle({ color: getComputedStyle(code).color });
    });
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
      await canvas.findByText("Unable to read this page's metadata: its ID isn't valid."),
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

/** Pressing Enter saves the title and moves the cursor into the page body. */
export const EditableTitle: Story = {
  args: { item: demoItem("resources/manual-page"), title: "manual-page" },
  decorators: [
    (Story) => (
      <DataSourceProvider liveChanges={false} sealedHtml={false} moves>
        <Story />
      </DataSourceProvider>
    ),
  ],
  parameters: {
    demoHandlers: [
      http.post("/v1/nests/:nestId/items/title", () =>
        HttpResponse.json({ path: "resources/trip-plan", moved: true, changeId: "change-1" }),
      ),
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const title = await canvas.findByRole("textbox", { name: "Title" });
    await expect(title).toHaveValue("Manual Page");
    await expect(title.closest("h1")).toHaveClass("nido-page-title");
  },
};

/** Leave CON in the title field and explain below it that Windows reserves this name. */
export const TitleNameReserved: Story = {
  args: EditableTitle.args,
  decorators: EditableTitle.decorators,
  parameters: {
    demoHandlers: [
      http.post("/v1/nests/:nestId/items/title", () =>
        HttpResponse.json(
          {
            error: {
              code: "reserved-name",
              message:
                "Unable to rename `resources/manual-page`: `con` is a reserved name on Windows",
              folderName: "con",
            },
          },
          { status: 400 },
        ),
      ),
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const title = await canvas.findByRole("textbox", { name: "Title" });
    await userEvent.clear(title);
    await userEvent.type(title, "CON{Enter}");
    await expect(await canvas.findByRole("alert")).toHaveTextContent(
      "“con” is a reserved name on Windows. Try a different title.",
    );
    await expect(title).toHaveValue("CON");
  },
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
        /^This page has \d+ blocks, over the warning limit \(10\)\. Opening it may be slow\.$/,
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
      "The page couldn't be loaded.",
    );
  },
};
