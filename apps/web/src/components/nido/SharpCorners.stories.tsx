import { timelineFromWindow } from "@nido/chats/client";
import { isTimelineWindow } from "@nido/chats/contract/guards";
import { ChatView, JumpToLatest, MessageBox, StatusLine, SummaryRow } from "@nido/chats/screens";
import { Slider } from "@nido/ui";
import { styleTemplates } from "@nido/ui/style-templates";
import { composeStories, type Meta, type StoryObj } from "@storybook/react-vite";
import { expect, fn, screen, userEvent, waitFor, within } from "storybook/test";
import answers from "@/demo/chats-answers.json";
import { demoItem } from "../../../.storybook/demo-items";
import { drawnInStyle } from "../../../.storybook/drawn-in-style";
import { withWorkspace } from "../../../.storybook/story-router";
import * as installs from "../chats/AgentInstall.stories";
import * as modes from "../chats/ModeMenu.stories";
import * as permissions from "../chats/PermissionCard.stories";
import * as steps from "../chats/StepDetail.stories";
import * as todos from "../chats/TodoList.stories";
import { MoveProgress } from "./move/MoveProgress";
import * as projectDialogs from "./new-item/NewProjectDialog.stories";
import * as pickers from "./page/SourcePicker.stories";
import * as toolbars from "./page/SelectionToolbar.stories";
import { PageMode } from "./PageMode";
import { FileCard } from "./preview/FileCard";
import * as previews from "./preview/PreviewMode.stories";
import { TrashBar, TrashBarDelete, TrashBarRestore } from "./trash/TrashBar";
import * as clashes from "./upload/UploadClashDialog.stories";

const meta = {
  title: "Nido/Sharp corners",
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "Sharp uses square corners. These stories check the styles the browser applies and report any rounded corners they find on the page, in a chat reply, or on the scroll bar.",
      },
      story: { inline: false, height: "40rem" },
    },
  },
  globals: { viewport: { value: "desktop" } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const loaded = { timeout: 15_000 };
const corners = ["TopLeft", "TopRight", "BottomRight", "BottomLeft"] as const;
const clear = /^(?:transparent|rgba\(0, 0, 0, 0\))$/;

/**
 * A corner can show through a background, border, shadow, or outline, or where the element clips its
 * contents.
 */
function drawsEdge(style: CSSStyleDeclaration) {
  return (
    !clear.test(style.backgroundColor) ||
    style.backgroundImage !== "none" ||
    style.boxShadow !== "none" ||
    style.outlineStyle !== "none" ||
    style.overflowX !== "visible" ||
    (style.borderTopWidth !== "0px" && !clear.test(style.borderTopColor))
  );
}

/**
 * Check `root` and its descendants in Sharp. List all four radii once per element with a visible
 * rounded corner. Report `::before` and `::after` on separate lines.
 */
function roundCorners(root: Element): string[] {
  return drawnInStyle("lyra", () =>
    [root, ...root.querySelectorAll("*")].flatMap((element) =>
      [undefined, "::before", "::after"].flatMap((layer) => {
        const style = getComputedStyle(element, layer);
        const drawn =
          layer === undefined ? element.getClientRects().length > 0 : style.content !== "none";
        const radius = corners.map((corner) => style[`border${corner}Radius`]);
        if (!drawn || !drawsEdge(style) || radius.every((value) => value === "0px")) return [];
        const name = `${element.tagName.toLowerCase()}.${element.getAttribute("class") ?? ""}`;
        return [`${name}${layer ?? ""}: ${radius.join(" ")}`];
      }),
    ),
  );
}

export const PageContent: Story = {
  name: "Page content",
  decorators: [withWorkspace],
  render: () => (
    <PageMode item={demoItem("resources/syntax-tour")} title="syntax-tour" onModeChange={fn()} />
  ),
  play: async ({ canvasElement }) => {
    await within(canvasElement).findAllByText("HTML", undefined, loaded);
    for (const part of [".nido-callout", ".nido-code-block", ":not(pre) > code"]) {
      await expect(canvasElement.querySelector(`.nido-markdown ${part}`)).not.toBeNull();
    }
    await expect(roundCorners(canvasElement)).toEqual([]);
  },
};

const list = (name: string) => (
  <ul>
    <li className={name}>
      <p>Charge the camera.</p>
    </li>
  </ul>
);

export const MarksOnAPage: Story = {
  name: "Highlights and tags on a page",
  render: () => (
    <div className="nido-markdown space-y-6 p-8">
      {["nido-outside-change", "nido-not-saved", "nido-kept nido-kept-mine"].map((name) => (
        <div key={name} className="space-y-6">
          <p className={name}>We land in Lisbon at 15:40.</p>
          {list(name)}
        </div>
      ))}
      <aside className="nido-callout nido-outside-change">Dinner is at eight.</aside>
      <hr className="nido-outside-change" />
      <p className="nido-picked-block">Saturday is for the old town.</p>
      <hr className="nido-picked-block" />
      <p>
        <a className="nido-link-current">The flat</a>{" "}
        <span className="nido-slash-typed">/code</span>
      </p>
      <p>
        <mark className="nido-find-mark">Porto</mark>
      </p>
      <div className="relative h-6">
        <button className="nido-not-saved-tag">Conflict</button>
      </div>
      <div className="ProseMirror" contentEditable suppressContentEditableWarning>
        <div data-nido-code="">
          <span className="nido-source-kind bg-accent" data-pick="" contentEditable={false}>
            TypeScript
          </span>
          <pre className="nido-code-block">const city = "Lisbon";</pre>
        </div>
      </div>
    </div>
  ),
  play: async ({ canvasElement }) => {
    await expect(roundCorners(canvasElement)).toEqual([]);
  },
};

const reply = answers.chats["CONV-000000000000000000000007"].timeline;

export const ChatReply: Story = {
  name: "Chat reply with a table and code",
  render: () => {
    if (!isTimelineWindow(reply)) throw new Error("Unable to read the demo chats.");
    return <ChatView items={timelineFromWindow(reply).items} agentName={() => "Fake agent"} />;
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole("table", undefined, loaded);
    await canvas.findByTitle("Copy Code", undefined, loaded);
    await expect(roundCorners(canvasElement)).toEqual([]);
  },
};

export const ScrollBar: Story = {
  name: "Scroll bar",
  render: () => (
    <div className="h-40 overflow-y-scroll" data-testid="scrolls">
      <div className="h-96" />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const box = within(canvasElement).getByTestId("scrolls");
    const corner = drawnInStyle(
      "lyra",
      () => getComputedStyle(box, "::-webkit-scrollbar-thumb").borderTopLeftRadius,
    );
    await expect(corner).toBe("0px");
  },
};

const { Selected } = composeStories(toolbars);
const { OnACodeBlock } = composeStories(pickers);
const { Default: NewProject } = composeStories(projectDialogs);
const { WithOthers } = composeStories(clashes);
const { Audio } = composeStories(previews);

export const TextToolbar: Story = {
  name: "Toolbar for selected text",
  render: () => <Selected />,
  play: async () => {
    const toolbar = await screen.findByRole("toolbar", { name: "Text styles" }, loaded);
    await expect(roundCorners(toolbar)).toEqual([]);
  },
};

export const LanguagePicker: Story = {
  name: "Code language picker",
  render: () => <OnACodeBlock />,
  play: async () => {
    const picker = await screen.findByRole("dialog", { name: "Kind and language" }, loaded);
    await expect(roundCorners(picker)).toEqual([]);
  },
};

export const ProjectDialog: Story = {
  name: "New project dialog",
  render: () => <NewProject />,
  play: async () => {
    const dialog = await screen.findByRole("dialog", { name: "New project" }, loaded);
    await expect(roundCorners(dialog)).toEqual([]);
  },
};

export const SheetOnAPhone: Story = {
  name: "File already exists, on a phone",
  globals: { viewport: { value: "phone" } },
  render: () => <WithOthers />,
  play: async () => {
    const sheet = await screen.findByRole("dialog", undefined, loaded);
    await expect(sheet).toHaveAttribute("data-slot", "sheet-content");
    await expect(roundCorners(sheet)).toEqual([]);
  },
};

export const BarsAndCards: Story = {
  name: "Move progress, slider, trash bar, and file placeholder",
  decorators: [withWorkspace],
  render: () => (
    <div className="space-y-8 p-8">
      <MoveProgress label="Moving" progress={null} />
      <Slider max={4} value={2} aria-label="Effort" valueText={String} />
      <TrashBar line="This page is in the trash.">
        <TrashBarRestore onRestore={fn()} />
        <TrashBarDelete onDelete={fn()} />
      </TrashBar>
      <FileCard item={null} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("progressbar")).toBeVisible();
    await expect(roundCorners(canvasElement)).toEqual([]);
  },
};

export const AudioControls: Story = {
  name: "Audio controls",
  render: () => <Audio />,
  play: async ({ canvasElement }) => {
    await waitFor(
      () => expect(canvasElement.querySelector("[data-preview-controls]")).not.toBeNull(),
      loaded,
    );
    await within(canvasElement).findAllByRole("slider", undefined, loaded);
    await expect(roundCorners(canvasElement)).toEqual([]);
  },
};

const { AllowOnce } = composeStories(permissions);
const { InTheReply, OneLine } = composeStories(todos);
const { OpenARead, OnPhone: StepOnPhone } = composeStories(steps);
const { OnPhone: ModeOnPhone } = composeStories(modes);

const working = { words: "Running tests", since: null };

export const ChatControls: Story = {
  name: "Chat buttons, to-dos, and steps",
  render: () => (
    <div className="space-y-8 p-8">
      <AllowOnce />
      <InTheReply />
      <OneLine />
      <OpenARead />
      <JumpToLatest status={null} indicator="dot" onJump={fn()} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("button", { name: /src\/auth\/login\.ts/ }, loaded),
    );
    await canvas.findByRole("region", { name: "Read src/auth/login.ts" }, loaded);
    const done = canvasElement.querySelector("ol .bg-status-success");
    const open = canvasElement.querySelector("ol .nido-todo-open");
    if (!done || !open) throw new Error("The list needs a completed and an open to-do.");
    const marks = () => [
      parseFloat(getComputedStyle(done).borderTopLeftRadius),
      parseFloat(getComputedStyle(open, "::before").borderTopLeftRadius),
    ];
    await expect(Math.min(...drawnInStyle("luma", marks))).toBeGreaterThan(8);
    await expect(drawnInStyle("lyra", marks)).toEqual([0, 0]);
    await expect(open.querySelector("svg")).not.toBeVisible();
    await expect(roundCorners(canvasElement)).toEqual([]);
  },
};

export const StepSheet: Story = {
  name: "Chat step details on a phone",
  globals: { viewport: { value: "phone" } },
  render: () => <StepOnPhone />,
  play: async ({ canvasElement }) => {
    await userEvent.click(
      await within(canvasElement).findByRole("button", { name: /login\.test\.ts/ }, loaded),
    );
    await expect(roundCorners(await screen.findByRole("dialog"))).toEqual([]);
  },
};

export const ModeSheet: Story = {
  name: "Mode menu on a phone",
  globals: { viewport: { value: "phone" } },
  render: () => <ModeOnPhone />,
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole("textbox", undefined, loaded));
    const button = await within(canvasElement).findByRole("button", { name: /^Mode/ }, loaded);
    await expect(roundCorners(button)).toEqual([]);
    await userEvent.click(button);
    await expect(roundCorners(await screen.findByRole("dialog", { name: "Mode" }))).toEqual([]);
  },
};

const { AboveMessageBox, FindingVersion, NotInstalled } = composeStories(installs);

/** Return the width in pixels of the widest ring around `element`, or 0 if there’s no ring. */
const ringWidth = (element: Element) =>
  Math.max(
    0,
    ...[...getComputedStyle(element).boxShadow.matchAll(/ 0px 0px 0px ([\d.]+)px/g)].map(
      ([, width]) => Number(width),
    ),
  );

export const AgentInstalls: Story = {
  name: "Agent installation",
  render: () => (
    <>
      <NotInstalled />
      <FindingVersion />
      <AboveMessageBox />
    </>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Cancel" })).toBeVisible();
    const round = roundCorners(canvasElement).filter((line) => !line.includes("animate-spin"));
    await expect(round).toEqual([]);
    const tile = canvasElement.querySelector("[aria-pressed=true] [data-slot=agent-tile]");
    if (!tile) throw new Error("The selected agent’s tile wasn’t found.");
    const drawn = () => [tile.getBoundingClientRect().height, ringWidth(tile)];
    await expect(drawnInStyle("luma", drawn)).toEqual([56, 3]);
    await expect(drawnInStyle("lyra", drawn)).toEqual([52, 1]);
    await expect(drawnInStyle("mira", drawn)).toEqual([48, 2]);
  },
};

export const AgentsOnAPhone: Story = {
  name: "Agent tiles on a phone",
  globals: { viewport: { value: "phone" } },
  render: () => <NotInstalled />,
  play: async ({ canvasElement }) => {
    const agent = within(canvasElement).getByRole("button", { name: "Claude Agent" });
    const root = document.documentElement;
    const before = root.getAttribute("data-size");
    try {
      root.setAttribute("data-size", "small");
      for (const style of styleTemplates) {
        const height = drawnInStyle(style, () => agent.getBoundingClientRect().height);
        await expect(height, style).toBeGreaterThanOrEqual(44);
      }
    } finally {
      if (before === null) root.removeAttribute("data-size");
      else root.setAttribute("data-size", before);
    }
  },
};

export const MessageBoxDuringDrag: Story = {
  name: "Dragging files over the message box",
  render: () => (
    <div className="p-8">
      <MessageBox
        text="Compare these"
        onTextChange={fn()}
        placeholder="Message Fake agent"
        working
        dropTarget
        onSend={async () => {}}
        onStop={fn()}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    await expect(roundCorners(canvasElement)).toEqual([]);
    const box = canvasElement.querySelector("[data-message-box]")!;
    await expect(drawnInStyle("luma", () => ringWidth(box))).toBe(3);
    await expect(drawnInStyle("lyra", () => ringWidth(box))).toBe(1);
  },
};

export const ChatRowHeights: Story = {
  name: "Chat row heights by style and size",
  render: () => (
    <div className="grid gap-2 p-4">
      {styleTemplates.flatMap((style) =>
        (["normal", "small"] as const).map((size) => (
          <div
            key={`${style} ${size}`}
            data-row={`${style} ${size}`}
            data-style-template={style}
            data-size={size}
          >
            <StatusLine status={working} replied={null} indicator="dot" />
            <SummaryRow lead="Worked for 48s" rest="5 steps" spoken="" onOpen={fn()} />
          </div>
        )),
      )}
    </div>
  ),
  play: async ({ canvasElement }) => {
    const height = (row: string, part: string) =>
      canvasElement.querySelector(`[data-row="${row}"] ${part}`)?.getBoundingClientRect().height ??
      0;
    for (const part of ["p", "button"]) {
      // Status and summary rows keep their original 30 px height in Soft at Normal.
      // Check that both get shorter in Sharp, in Dense, and when Size is set to Small.
      expect(height("luma normal", part)).toBeCloseTo(30, 1);
      expect(height("luma small", part)).toBeCloseTo(27, 1);
      expect(height("lyra normal", part)).toBeCloseTo(26, 1);
      expect(height("mira normal", part)).toBeCloseTo(22, 1);
    }
  },
};
