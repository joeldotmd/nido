import { timelineFromWindow } from "@nido/chats/client";
import { isTimelineWindow } from "@nido/chats/contract/guards";
import { ChatView } from "@nido/chats/screens";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, within } from "storybook/test";
import answers from "@/demo/chats-answers.json";
import { demoItem } from "../../../.storybook/demo-items";
import { withWorkspace } from "../../../.storybook/story-router";
import { PageMode } from "./PageMode";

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
  globals: { viewport: { value: "desktop" }, styleTemplate: "lyra" },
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
 * List the four corner radii for each descendant with a visible rounded corner. Report `::before` and
 * `::after` on separate lines.
 */
function roundCorners(root: Element): string[] {
  return [...root.querySelectorAll("*")].flatMap((element) =>
    [undefined, "::before", "::after"].flatMap((layer) => {
      const style = getComputedStyle(element, layer);
      const drawn =
        layer === undefined ? element.getClientRects().length > 0 : style.content !== "none";
      const radius = corners.map((corner) => style[`border${corner}Radius`]);
      if (!drawn || !drawsEdge(style) || radius.every((value) => value === "0px")) return [];
      const name = `${element.tagName.toLowerCase()}.${element.getAttribute("class") ?? ""}`;
      return [`${name}${layer ?? ""}: ${radius.join(" ")}`];
    }),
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
    const thumb = getComputedStyle(
      within(canvasElement).getByTestId("scrolls"),
      "::-webkit-scrollbar-thumb",
    );
    await expect(thumb.borderTopLeftRadius).toBe("0px");
  },
};
