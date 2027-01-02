import { timelineFromWindow } from "@nido/chats/client";
import { isTimelineWindow } from "@nido/chats/contract/guards";
import { BoxFiles, ChatView, MessageBox, type BoxFile } from "@nido/chats/screens";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useRef, useState } from "react";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import answers from "@/demo/chats-answers.json";
import { StoryRouter, withWorkspace } from "../../../.storybook/story-router";
import { WorkspacePage } from "../nido/WorkspacePage";

const window007 = answers.chats["CONV-000000000000000000000007"].timeline;
if (!isTimelineWindow(window007)) throw new Error("Unable to read the demo chats.");
const { items } = timelineFromWindow(window007);

/** A chat page with a glass message box over a demo conversation. */
function ChatWithBox({
  draft = "",
  notice,
  files = [],
}: {
  draft?: string;
  notice?: string;
  files?: BoxFile[];
}) {
  const [text, setText] = useState(draft);
  const scrollRef = useRef<HTMLDivElement>(null);
  return (
    <WorkspacePage
      crumbs={[{ label: "Chat" }]}
      scrollRef={scrollRef}
      footer={
        <div className="pointer-events-auto mx-auto w-full max-w-[768px] px-5 pt-1 pb-4 max-sm:px-4">
          <MessageBox
            glass
            text={text}
            onTextChange={setText}
            placeholder="Message Fake agent"
            working={false}
            notice={notice}
            hasFiles={files.length > 0}
            above={
              files.length > 0 ? (
                <BoxFiles files={files} mostBytes={20 * 1_048_576} onRemove={() => {}} />
              ) : undefined
            }
            onSend={async () => setText("")}
            onStop={() => {}}
          />
        </div>
      }
    >
      <ChatView items={items} agentName={() => "Fake agent"} />
    </WorkspacePage>
  );
}

const meta = {
  title: "Chats/GlassMessageBox",
  tags: ["autodocs"],
  component: ChatWithBox,
  parameters: {
    layout: "fullscreen",
    docs: { description: { component: "A glass message box over a demo conversation." } },
  },
  decorators: [
    withWorkspace,
    (Story) => (
      <StoryRouter address="/">
        <div className="bg-canvas h-[560px]">
          <Story />
        </div>
      </StoryRouter>
    ),
  ],
} satisfies Meta<typeof ChatWithBox>;

export default meta;
type Story = StoryObj<typeof meta>;

const parts = (canvasElement: HTMLElement) => {
  const field = within(canvasElement).getByRole("textbox", { name: "Message Fake agent" });
  const box = field.closest<HTMLElement>("[data-message-box]")!;
  const space = canvasElement.querySelector<HTMLElement>("[data-footer-space]")!;
  return { field, box, space, scroller: space.parentElement! };
};

/**
 * The conversation scrolls behind the empty box's glass. At the end,
 * the last message clears the box.
 */
export const OneRow: Story = {
  play: async ({ canvasElement }) => {
    const { box, space, scroller } = parts(canvasElement);
    await waitFor(() => expect(space.offsetHeight).toBeGreaterThan(box.offsetHeight));
    await expect(scroller.getBoundingClientRect().bottom).toBeGreaterThan(
      box.getBoundingClientRect().bottom,
    );
    await expect(getComputedStyle(box).backdropFilter).toBe("blur(12px)");
    // A mask here slows down scrolling.
    await expect(getComputedStyle(scroller).maskImage).toBe("none");

    scroller.scrollTop = scroller.scrollHeight;
    const last = space.previousElementSibling!;
    await waitFor(() =>
      expect(last.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        box.getBoundingClientRect().top,
      ),
    );
    scroller.scrollTop = 0;
  },
};

/**
 * A draft makes the box taller, on the same glass. The space at the end grows with the box.
 */
export const Tall: Story = {
  args: { draft: "Turn these notes into a short summary.\nKeep the table.", notice: "Notice" },
  play: async ({ canvasElement }) => {
    const { field, box, space } = parts(canvasElement);
    await waitFor(() => expect(getComputedStyle(box).backdropFilter).toBe("blur(12px)"));
    const before = space.offsetHeight;
    await userEvent.type(field, "{Shift>}{Enter}{/Shift}One more line");
    await waitFor(() => expect(space.offsetHeight).toBeGreaterThan(before));
  },
};

/**
 * With Surface style set to Solid, nothing shows through the box or the area around it.
 * Both also turn solid when the system asks for less transparency or more contrast.
 */
export const Solid: Story = {
  args: { draft: "Turn these notes into a short summary." },
  globals: { surface: "solid" },
  play: async ({ canvasElement }) => {
    const { box, space } = parts(canvasElement);
    const area = space.parentElement!.nextElementSibling!;
    await waitFor(() => expect(getComputedStyle(box).backdropFilter).toBe("blur(0px)"));
    const canvas = getComputedStyle(canvasElement.querySelector(".bg-canvas")!).backgroundColor;
    await expect(getComputedStyle(area).backgroundColor).toBe(canvas);
  },
};

/** With Surface style set to Inverted glass, the box is dark in the Light theme. */
export const InvertedGlass: Story = {
  args: { draft: "Turn these notes into a short summary." },
  globals: { surface: "inverted-glass" },
  play: async ({ canvasElement }) => {
    const { box, field } = parts(canvasElement);
    await expect(getComputedStyle(box).colorScheme).toBe("dark");
    await expect(getComputedStyle(box).backdropFilter).toBe("blur(12px)");
    await expect(getComputedStyle(field).color).toMatch(/^color\(srgb 0\.94/);
  },
};

/** In the Dark theme, the box is light. */
export const InvertedGlassDark: Story = {
  ...InvertedGlass,
  globals: { surface: "inverted-glass", theme: "dark" },
  play: async ({ canvasElement }) => {
    const { box, field } = parts(canvasElement);
    await expect(getComputedStyle(box).colorScheme).toBe("light");
    await expect(getComputedStyle(field).color).toBe("oklch(0.28908 0 0)");
  },
};

/** When a file is too large, only its square appears in the glass message box. */
export const RefusedFile: Story = {
  args: {
    draft: "Which one is newer?",
    files: [
      {
        key: "holiday",
        name: "holiday.mov",
        kind: "file",
        size: 21 * 1_048_576,
        progress: null,
        failure: "too-large",
      },
    ],
  },
  play: async ({ canvasElement }) => {
    const { box } = parts(canvasElement);
    await waitFor(() => expect(getComputedStyle(box).backdropFilter).toBe("blur(12px)"));
    await expect(within(box).getByRole("group", { name: /^holiday\.mov/ })).toBeVisible();
  },
};

/** The tooltip fits on a phone screen even when a long file name has no spaces. */
export const RefusedLongName: Story = {
  args: {
    files: [
      {
        ...RefusedFile.args!.files![0]!,
        key: "report",
        name: "Quarterly_report_2026_final_version_with_all_comments_and_changes_from_the_team_meeting.pdf",
        kind: "pdf",
      },
    ],
  },
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement }) => {
    const { box } = parts(canvasElement);
    within(box)
      .getByRole("group", { name: /^Quarterly_report/ })
      .focus();
    const tooltip = await screen.findByRole("tooltip");
    await waitFor(() => {
      const { left, right } = tooltip.getBoundingClientRect();
      expect(left).toBeGreaterThanOrEqual(0);
      expect(right).toBeLessThanOrEqual(window.innerWidth);
    });
    await expect(tooltip.scrollWidth).toBeLessThanOrEqual(tooltip.clientWidth);
  },
};
