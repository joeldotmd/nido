import type { Meta, StoryObj } from "@storybook/react-vite";
import { UiIcon } from "@nido/ui";
import { useState } from "react";
import { expect, fn, screen, userEvent, waitFor } from "storybook/test";
import { withWorkspace } from "../../../../.storybook/story-router";
import type { ItemSummary } from "@nido/core/content-contract";
import { pageSummary } from "@/test/page-summary";
import { LinkBox, type LinkBoxStart } from "./LinkBox";
import { LinkedItemIcon } from "./LinkPopup";

/** A Page's lines with the Link box open under the selected text or the link. */
function BoxInText({
  start,
  withText = false,
  linked = false,
  pages,
  onApply,
  onClose,
  onPick,
}: {
  start: LinkBoxStart;
  withText?: boolean;
  linked?: boolean;
  /** The Nest's Pages, which the box finds by the letters typed; none to find without them. */
  pages?: ItemSummary[];
  onApply: () => void;
  onClose: () => void;
  onPick?: (page: ItemSummary, text: string | null) => void;
}) {
  const [anchor, setAnchor] = useState<HTMLSpanElement | null>(null);
  const [query, setQuery] = useState("");
  const wanted = query.toLowerCase();
  const found =
    query === ""
      ? null
      : {
          query,
          pages: (pages ?? []).filter((page) => page.name.toLowerCase().includes(wanted)),
        };
  return (
    <div className="nido-markdown max-w-xl p-10 pb-72">
      <p>We land in Lisbon at 15:40 and take the metro to the flat.</p>
      <p>
        Saturday is for the old town. The day before, book the{" "}
        {withText ? (
          <span ref={setAnchor}>tickets.</span>
        ) : (
          <>
            {linked ? (
              <a>
                <span ref={setAnchor} className="nido-link-current">
                  tram tickets
                </span>
              </a>
            ) : (
              <span ref={setAnchor} className="nido-link-box-text">
                tram tickets
              </span>
            )}
            .
          </>
        )}
      </p>
      <p>Dinner is at eight, a short walk from the flat.</p>
      {anchor ? (
        <LinkBox
          start={start}
          withText={withText}
          anchor={anchor}
          pageSearch={
            pages === undefined
              ? undefined
              : {
                  found,
                  nestName: "Personal",
                  onQuery: setQuery,
                  onPick: onPick ?? (() => undefined),
                }
          }
          onApply={onApply}
          onClose={onClose}
        />
      ) : null}
    </div>
  );
}

const meta = {
  title: "Nido/Page/LinkBox",
  tags: ["autodocs"],
  component: BoxInText,
  decorators: [withWorkspace],
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          'The Link box, from Ctrl/⌘+K or the link popup\'s Edit. With text selected it\'s one row, the field and Apply, its label "Link" for screen readers only; with nothing selected it has two labelled fields, Link then Text. Edit on a web link holds its address, selected; on a link to a page, the page\'s name as a chip, which the cross clears. Apply is dimmed until the field holds a link: a link kind such as `https:` or `tel:`, or "www.". An address Nido never opens is refused under the field once typing has paused. On a phone it sits full width above the keyboard, with the refusal above the field.',
      },
      story: { inline: false, height: "24rem" },
    },
  },
  args: { start: { kind: "empty" }, onApply: fn(), onClose: fn() },
} satisfies Meta<typeof BoxInText>;

export default meta;
type Story = StoryObj<typeof meta>;

const field = () => screen.findByRole("textbox", { name: "Link" });
const apply = () => screen.findByRole("button", { name: "Apply" });

/** Ctrl/⌘+K on selected text: one row, the placeholder, Apply dimmed. */
export const OneRow: Story = {
  play: async () => {
    await waitFor(async () => expect(await field()).toHaveFocus());
    await expect(await field()).toHaveAttribute("placeholder", "Page name or link");
    await expect(await apply()).toBeDisabled();
  },
};

/** An address pasted: Apply can be used. */
export const AddressPasted: Story = {
  play: async ({ args }) => {
    await userEvent.type(await field(), "https://example.com/tram-tickets");
    await expect(await apply()).toBeEnabled();
    await userEvent.keyboard("{Enter}");
    await expect(args.onApply).toHaveBeenCalledWith({
      href: "https://example.com/tram-tickets",
      text: null,
    });
  },
};

/** Text that isn't a link, such as "example.com": Apply stays dimmed. */
export const NotALink: Story = {
  play: async () => {
    await userEvent.type(await field(), "example.com");
    await expect(await apply()).toBeDisabled();
  },
};

/** Ctrl/⌘+K with nothing selected: Link, then Text, both labelled. */
export const TwoFields: Story = {
  args: { withText: true },
  play: async () => {
    await waitFor(async () => expect(await field()).toHaveFocus());
    await expect(screen.getByRole("textbox", { name: "Text" })).toHaveAttribute(
      "placeholder",
      "Text",
    );
  },
};

/** Both filled in. */
export const TwoFieldsFilled: Story = {
  args: { withText: true },
  play: async () => {
    await userEvent.type(await field(), "https://example.com/tram-tickets");
    await userEvent.type(screen.getByRole("textbox", { name: "Text" }), "Tram tickets");
    await expect(await apply()).toBeEnabled();
  },
};

/** Edit on a web link: its address, selected. */
export const EditWebLink: Story = {
  args: { linked: true, start: { kind: "address", href: "https://example.com/tram-tickets" } },
  play: async () => {
    const input = await field();
    await waitFor(() => expect(input).toHaveFocus());
    await expect(input).toHaveProperty("selectionEnd", "https://example.com/tram-tickets".length);
  },
};

/** Edit on a link to a Page: its name as a chip, with the Page's icon. */
export const EditPageLink: Story = {
  args: {
    linked: true,
    start: { kind: "chip", icon: <LinkedItemIcon path="areas/health" />, name: "health" },
  },
  play: async () => {
    await expect(await screen.findByText("health")).toBeInTheDocument();
    await expect(await apply()).toBeEnabled();
  },
};

/** Edit on a link to a heading on the Page: the heading's name as a chip. */
export const EditHeadingLink: Story = {
  args: {
    linked: true,
    start: { kind: "chip", icon: <UiIcon icon="nido.link.heading" />, name: "Saturday" },
  },
};

/** A link that runs code: once typing pauses, the reason under the field, and Apply dimmed. */
export const RefusedCode: Story = {
  play: async () => {
    await userEvent.type(await field(), "javascript:alert(1)");
    await expect(
      await screen.findByText("Links that run code are not allowed due to security reasons."),
    ).toBeInTheDocument();
    await expect(await field()).toHaveAttribute("aria-invalid", "true");
    await expect(await apply()).toBeDisabled();
  },
};

/** A file on this computer. */
export const RefusedFile: Story = {
  play: async () => {
    await userEvent.type(await field(), "file:///home/me/tickets.pdf");
    await expect(
      await screen.findByText("The browser blocks links to files on this computer."),
    ).toBeInTheDocument();
  },
};

/**
 * Makes the page look as it does with a phone's keyboard open: the visible part 300px shorter
 * than the window. Undone after the story.
 */
function keyboardOpen() {
  const real = Object.getOwnPropertyDescriptor(window, "visualViewport");
  const fake = Object.assign(new EventTarget(), {
    height: window.innerHeight - 300,
    scale: 1,
    offsetTop: 0,
  });
  Object.defineProperty(window, "visualViewport", { value: fake, configurable: true });
  return () => {
    if (real) Object.defineProperty(window, "visualViewport", real);
    else Reflect.deleteProperty(window, "visualViewport");
  };
}

/** On a phone, with the keyboard open: full width above it. */
export const OnPhone: Story = {
  globals: { viewport: { value: "phone" } },
  beforeEach: keyboardOpen,
  play: async () => {
    await waitFor(async () => expect(await field()).toHaveFocus());
  },
};

/** On a phone, refused: the reason above the field. */
export const RefusedOnPhone: Story = {
  globals: { viewport: { value: "phone" } },
  beforeEach: keyboardOpen,
  play: async () => {
    await userEvent.type(await field(), "javascript:alert(1)");
    await expect(
      await screen.findByText("Links that run code are not allowed due to security reasons."),
    ).toBeInTheDocument();
  },
};

/** On a phone with nothing selected: Link and Text stacked above the keyboard, Apply beside Text. */
export const TwoFieldsOnPhone: Story = {
  args: { withText: true },
  globals: { viewport: { value: "phone" } },
  beforeEach: keyboardOpen,
  play: async () => {
    await userEvent.type(await field(), "https://example.com/tram-tickets");
    await userEvent.type(screen.getByRole("textbox", { name: "Text" }), "Tram tickets");
  },
};

/** On a phone, Edit on a web link: the same bar, the address selected. */
export const EditWebLinkOnPhone: Story = {
  args: { linked: true, start: { kind: "address", href: "https://example.com/tram-tickets" } },
  globals: { viewport: { value: "phone" } },
  beforeEach: keyboardOpen,
  play: async () => {
    await waitFor(async () => expect(await field()).toHaveFocus());
  },
};

/** On a phone, Edit on a link to a Page: the same bar, the Page's name as a chip. */
export const EditPageLinkOnPhone: Story = {
  args: {
    linked: true,
    start: { kind: "chip", icon: <LinkedItemIcon path="areas/health" />, name: "health" },
  },
  globals: { viewport: { value: "phone" } },
  beforeEach: keyboardOpen,
  play: async () => {
    await expect(await screen.findByText("health")).toBeInTheDocument();
  },
};

/** Edit on a link to a file: its name as a chip, as for a Page. */
export const EditFileLink: Story = {
  args: {
    linked: true,
    start: {
      kind: "chip",
      icon: <LinkedItemIcon path="trips/metro-map.png" />,
      name: "metro-map.png",
    },
  },
};

const officeLine = "Links that open Office apps are not allowed due to browser security reasons.";

/** An Office link: refused like a link that runs code, with its own reason. */
export const RefusedOffice: Story = {
  play: async () => {
    await userEvent.type(await field(), "ms-word:ofe|u|a.docx");
    await expect(await screen.findByText(officeLine)).toBeInTheDocument();
    await expect(await apply()).toBeDisabled();
  },
};

/** An Office link on a phone: the reason above the field. */
export const RefusedOfficeOnPhone: Story = {
  globals: { viewport: { value: "phone" } },
  beforeEach: keyboardOpen,
  play: async () => {
    await userEvent.type(await field(), "ms-word:ofe|u|a.docx");
    await expect(await screen.findByText(officeLine)).toBeInTheDocument();
  },
};

/** Pages in the Nest, two of them with one name. */
const TRIP_PAGES = [
  pageSummary("Packing list.md"),
  pageSummary("camping/2025/Packing list.md"),
  pageSummary("ideas/Backpacking routes.md"),
  pageSummary("Budget.md"),
];

/** Letters typed: the Pages whose names hold them, each with its folder under it, the first marked. */
export const FindsPages: Story = {
  args: { pages: TRIP_PAGES, onPick: fn() },
  play: async ({ args }) => {
    await userEvent.type(await field(), "pack");
    const rows = await screen.findAllByRole("option");
    await expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual([
      "Packing list.md",
      "Packing list.md",
      "Backpacking routes.md",
    ]);
    await expect(rows[0]).toHaveAttribute("aria-selected", "true");
    // The page behind the box must not show through the gray patch under a folder's path.
    const path = screen.getByText("ideas", { selector: ".nido-inline-code" });
    await expect(getComputedStyle(path).backgroundColor).not.toMatch(/rgba|\//);
    await expect(await apply()).toBeDisabled();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect(args.onPick).toHaveBeenCalledWith(TRIP_PAGES[1], null);
  },
};

const MANY_PAGES = Array.from({ length: 20 }, (_, at) => pageSummary(`camping/Day ${at + 1}.md`));

/** More Pages than fit: the arrow keys scroll the list, so the marked row stays in sight. Pointing doesn't. */
export const ArrowKeysScroll: Story = {
  args: { pages: MANY_PAGES },
  play: async () => {
    await userEvent.type(await field(), "day");
    const list = await screen.findByRole("listbox", { name: "Pages" });
    await expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
    const marked = async (name: string) => {
      const row = screen.getByRole("option", { selected: true });
      await expect(row).toHaveAccessibleName(name);
      const { top, bottom } = row.getBoundingClientRect();
      const box = list.getBoundingClientRect();
      await expect(top).toBeGreaterThanOrEqual(box.top - 1);
      await expect(bottom).toBeLessThanOrEqual(box.bottom + 1);
    };
    await userEvent.keyboard("{ArrowDown>12/}");
    await marked("Day 13.md");
    await userEvent.keyboard("{ArrowDown>7/}");
    await marked("Day 20.md");
    // Past the last row, the mark goes back to the first.
    await userEvent.keyboard("{ArrowDown}");
    await marked("Day 1.md");
    await userEvent.keyboard("{ArrowUp}");
    await marked("Day 20.md");
    // Pointing at a row cut off at the edge marks it without moving the list under the mouse.
    list.scrollTop = 20;
    const cut = screen.getByRole("option", { name: "Day 1.md" });
    await expect(cut.getBoundingClientRect().top).toBeLessThan(list.getBoundingClientRect().top);
    await userEvent.hover(cut);
    await expect(cut).toHaveAttribute("aria-selected", "true");
    await expect(list.scrollTop).toBe(20);
    // The next key scrolls again.
    await userEvent.keyboard("{ArrowUp}");
    await marked("Day 20.md");
  },
};

/** Letters that match no Page. */
export const NoPagesMatch: Story = {
  args: { pages: TRIP_PAGES },
  play: async () => {
    await userEvent.type(await field(), "tramm");
    await expect(await screen.findByText("No pages match.")).toBeInTheDocument();
  },
};

/** A link pasted: no pages, and no "No pages match.". */
export const NoPagesUnderALink: Story = {
  args: { pages: TRIP_PAGES },
  play: async () => {
    await userEvent.type(await field(), "https://example.com/tram-tickets");
    await expect(await apply()).toBeEnabled();
    await expect(screen.queryByText("No pages match.")).toBeNull();
    await expect(screen.queryAllByRole("option")).toHaveLength(0);
  },
};

/** On a phone: the Pages found above the field, the keyboard under it. */
export const FindsPagesOnPhone: Story = {
  args: { pages: TRIP_PAGES },
  globals: { viewport: { value: "phone" } },
  beforeEach: keyboardOpen,
  play: async () => {
    await userEvent.type(await field(), "pack");
    const [first] = await screen.findAllByRole("option");
    await waitFor(async () =>
      expect(first!.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        (await field()).getBoundingClientRect().top,
      ),
    );
  },
};
