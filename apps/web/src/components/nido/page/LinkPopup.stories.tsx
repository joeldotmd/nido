import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, screen, userEvent, within } from "storybook/test";
import { withWorkspace } from "../../../../.storybook/story-router";
import type { PanelPosition } from "../workspace-context";
import { LinkPopup, type LinkPlace } from "./LinkPopup";

/** A line of a Page with one link, and its popup open under it. */
function LinkInText({
  place,
  removable = true,
  onOpen,
  onOpenNewTab,
  onOpenIn,
  onEdit,
  onRemove,
}: {
  place: LinkPlace;
  removable?: boolean;
  onOpen: () => void;
  onOpenNewTab?: () => void;
  onOpenIn?: (panel: PanelPosition) => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const [link, setLink] = useState<HTMLAnchorElement | null>(null);
  const broken = place.kind === "broken";
  return (
    <div className="nido-markdown max-w-xl p-10 pb-56">
      <p>
        The day before, book the{" "}
        <a ref={setLink} className={broken ? "nido-link-broken" : undefined}>
          <span className="nido-link-current">tram tickets</span>
        </a>
        .
      </p>
      {link ? (
        <LinkPopup
          place={place}
          anchor={link}
          onOpen={onOpen}
          onOpenNewTab={onOpenNewTab}
          onOpenIn={onOpenIn}
          onEdit={removable ? onEdit : undefined}
          onRemove={removable ? onRemove : undefined}
          onClose={() => {}}
        />
      ) : null}
    </div>
  );
}

const meta = {
  title: "Nido/Page/LinkPopup",
  tags: ["autodocs"],
  component: LinkInText,
  decorators: [withWorkspace],
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "Right-click or long-press a link, press the Menu key inside it, select some of its text or click a broken link to see the popup. The first line shows the destination. For an item, Open in new tab creates a tab in the main panel from any panel, or selects an existing tab where it is. On larger screens, Open in… lets you choose Left panel, Main panel, or Right panel. Edit opens the Link box. Remove keeps the text. Both actions require an editable link. A broken link shows the reason and disables Open. Links handled by another app, such as `tel:`, have no popup.",
      },
      story: { inline: false, height: "20rem" },
    },
  },
  args: {
    place: { kind: "web", href: "https://example.com/tram-tickets" },
    onOpen: fn(),
    onEdit: fn(),
    onRemove: fn(),
  },
} satisfies Meta<typeof LinkInText>;

export default meta;
type Story = StoryObj<typeof meta>;

const menu = () => screen.findByRole("menu");

/** A web link: its address, a line, then Open, Edit and Remove. */
export const WebLink: Story = {
  play: async ({ args }) => {
    const popup = await menu();
    await expect(popup).toHaveAccessibleName("https://example.com/tram-tickets");
    await expect(within(popup).getByRole("separator")).toBeInTheDocument();
    await expect(
      within(popup)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual(["Open", "Edit", "Remove"]);
    await userEvent.click(within(popup).getByRole("menuitem", { name: "Open" }));
    await expect(args.onOpen).toHaveBeenCalledOnce();
  },
};

/**
 * A link to a Page: its name and icon, as the sidebar shows them; Open with an arrow, Open in new
 * tab, and "Open in…" with the panels.
 */
export const PageLink: Story = {
  args: { place: { kind: "item", path: "areas/health" }, onOpenNewTab: fn(), onOpenIn: fn() },
  play: async ({ args }) => {
    const popup = await menu();
    await expect(popup).toHaveAccessibleName("health");
    await expect(
      within(popup)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual(["Open", "Open in new tab", "Open in…", "Edit", "Remove"]);
    await expect(within(popup).getAllByRole("separator")).toHaveLength(2);
  },
};

/** "Open in…" open: the panels a tab's "Move to…" lists. */
export const PageLinkOpenIn: Story = {
  args: PageLink.args,
  play: async ({ args }) => {
    const popup = await menu();
    await userEvent.click(within(popup).getByRole("menuitem", { name: "Open in…" }));
    const panels = await screen.findByRole("menuitem", { name: "Right panel" });
    await expect(screen.getByRole("menuitem", { name: "Main panel" })).toBeInTheDocument();
    await userEvent.click(panels);
    await expect(args.onOpenIn).toHaveBeenCalledWith("right");
  },
};

/** A link to a Page on a phone: Open in new tab, but no other panel to open it in. */
export const PageLinkOnPhone: Story = {
  args: { place: { kind: "item", path: "areas/health" }, onOpenNewTab: fn() },
  play: async ({ args }) => {
    const popup = await menu();
    await expect(
      within(popup)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual(["Open", "Open in new tab", "Edit", "Remove"]);
    await userEvent.click(within(popup).getByRole("menuitem", { name: "Open in new tab" }));
    await expect(args.onOpenNewTab).toHaveBeenCalledOnce();
  },
};

/** A link to a heading on the same Page. */
export const HeadingLink: Story = {
  args: { place: { kind: "heading", text: "Saturday" } },
  play: async () => {
    await expect(await menu()).toHaveAccessibleName("Saturday");
  },
};

/** A broken link: Open is dimmed, can't be used, and the reason is its description. */
export const BrokenLink: Story = {
  args: { place: { kind: "broken", reason: "No item at this link." } },
  play: async ({ args }) => {
    const popup = await menu();
    const open = within(popup).getByRole("menuitem", { name: "Open" });
    await expect(open).toHaveAttribute("aria-disabled", "true");
    await expect(open).toHaveAccessibleDescription("No item at this link.");
    await userEvent.click(open, { pointerEventsCheck: 0 });
    await expect(args.onOpen).not.toHaveBeenCalled();
    await userEvent.click(within(popup).getByRole("menuitem", { name: "Remove" }));
    await expect(args.onRemove).toHaveBeenCalledOnce();
  },
};

/** The longest reason takes two lines; the line is at most 280px wide. */
export const BrokenLinkThatRunsCode: Story = {
  args: {
    place: {
      kind: "broken",
      reason: "Links that run code are not allowed due to security reasons.",
    },
  },
};

/** A link the Page can't change, such as on a read-only Page or in a table: no Edit or Remove. */
export const WithoutRemove: Story = {
  args: { removable: false },
  play: async () => {
    const popup = await menu();
    await expect(
      within(popup)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual(["Open"]);
  },
};
