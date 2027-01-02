import type { TurnRecord } from "@nido/chats/contract";
import {
  ChangedItems,
  ChatView,
  ItemLinks,
  type ItemLinkActions,
  type ShownItem,
} from "@nido/chats/screens";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fireEvent, fn, screen, userEvent, waitFor, within } from "storybook/test";
import { ItemIcon } from "../nido/ItemIcon";

const shown = (path: string, change: Partial<ShownItem> = {}): ShownItem => ({
  path,
  name: path.split("/").at(-1)!,
  icon: <ItemIcon kind="page" />,
  details: ["Page", "Today, 9:41"],
  isPage: true,
  gone: null,
  ...change,
});

const items: Record<string, ShownItem> = {
  "projects/site/launch-plan.md": shown("projects/site/launch-plan.md", { name: "Launch plan" }),
  "projects/site/tasks": shown("projects/site/tasks", {
    name: "Tasks",
    icon: <ItemIcon kind="page" layout="board" />,
    details: ["Collection", "12 items", "Yesterday, 18:02"],
  }),
  "projects/site/a-long-name.md": shown("projects/site/a-long-name.md", {
    name: "Everything we learned from the first three weeks of talking to people about the launch",
  }),
  "projects/site/src/timer.ts": shown("projects/site/src/timer.ts", {
    icon: <ItemIcon kind="file" name="timer.ts" />,
    details: ["TypeScript", "4.2 kB", "Today, 9:41"],
    isPage: false,
  }),
  "projects/site/old-plan.md": shown("projects/site/old-plan.md", {
    details: [],
    isPage: null,
    gone: "in-trash",
  }),
  "projects/site/gone.md": shown("projects/site/gone.md", {
    details: [],
    isPage: null,
    gone: "missing",
  }),
};

const openFile = fn();
const actions: ItemLinkActions = {
  openFile,
  itemAddress: (path, hash) => `#/${path}${hash && `#${hash}`}`,
  Item: ({ path, children }) => children(items[path] ?? shown(path)),
  places: { folder: "/nest/projects/site", nestFolders: ["/nest"], complete: true },
};

function Reply({ text, files }: { text: string; files: TurnRecord["files"] }) {
  return (
    <ItemLinks value={actions}>
      <div className="pt-16">
        <ChatView
          agentName={() => "Codex"}
          items={[{ id: "turn:1", turnId: "turn", kind: "reply-text", text }]}
          turns={[{ id: "turn", endedAt: "2027-01-02T10:00:00.000Z", files } as TurnRecord]}
          turnFooter={({ turn }) => <ChangedItems turn={turn} />}
        />
      </div>
    </ItemLinks>
  );
}

const meta = {
  title: "Chats/ItemParts",
  tags: ["autodocs"],
  component: Reply,
  parameters: {
    docs: {
      description: {
        component:
          "A link to a Page or Collection alone on its line shows as a card. Inside a sentence or a list it stays a link. Below an ended reply, each Page it changed has a card, unless its text shows one, and each other file a chip with the lines added and removed. More than three cards fold into one row. Hover over a card, chip or link, focus it, or press and hold it to see the item's name, full path, kind and details.",
      },
    },
  },
  args: { text: "", files: [] },
  beforeEach: () => {
    openFile.mockClear();
  },
} satisfies Meta<typeof Reply>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Click a card to open its item. */
export const Cards: Story = {
  args: {
    text: "The plan is ready:\n\n[the plan](launch-plan.md)\n\nEach step is in [Tasks](tasks), with the notes:\n\n[Tasks](tasks)\n[notes](a-long-name.md)\n\nThe [release guide](https://example.com/guide) lists the next steps.",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const card = canvas.getByRole("link", { name: /^Launch plan/ });
    await expect(canvas.getByRole("link", { name: "Tasks" })).not.toHaveAttribute("data-item-card");
    await expect(canvasElement.querySelectorAll("[data-item-card]")).toHaveLength(3);
    await userEvent.click(card);
    await expect(openFile).toHaveBeenCalledWith(
      "projects/site/launch-plan.md",
      expect.anything(),
      "",
    );
  },
};

/** A card keeps its height when nothing is at its path anymore. */
export const Gone: Story = {
  args: {
    text: "[old plan](old-plan.md)\n\n[gone](gone.md)\n\n[the plan](launch-plan.md)",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("In the trash")).toBeVisible();
    await expect(canvas.getByText("Not found")).toBeVisible();
    const heights = [...canvasElement.querySelectorAll("[data-item-card]")].map(
      (card) => card.getBoundingClientRect().height,
    );
    await expect(new Set(heights).size).toBe(1);
  },
};

const file = (path: string, added: number, removed: number) => ({ path, added, removed });

/** One page, one Collection's page, and two other files. */
export const Changed: Story = {
  args: {
    text: "I wrote the launch plan and made the timer stop after 30 minutes.",
    files: [
      file("launch-plan.md", 24, 0),
      file("tasks/page.md", 3, 1),
      file("src/timer.ts", 12, 4),
      file("package.json", 1, 1),
    ],
  },
  play: async ({ canvasElement }) => {
    const chip = within(canvasElement).getByRole("link", { name: /^timer\.ts/ });
    await expect(chip).toHaveAccessibleName("timer.ts 12 lines added, 4 lines removed");
    await userEvent.click(chip);
    await expect(openFile).toHaveBeenCalledWith(
      "projects/site/src/timer.ts",
      expect.anything(),
      "",
    );
  },
};

/** The card in the text also shows the lines changed, so there's none below for that page. */
export const ChangedInText: Story = {
  args: {
    text: "The plan is ready:\n\n[the plan](launch-plan.md)\n\nEach step is in [Tasks](tasks).",
    files: [file("launch-plan.md", 24, 0), file("tasks/page.md", 3, 1)],
  },
  play: async ({ canvasElement }) => {
    const cards = [...canvasElement.querySelectorAll("[data-item-card]")];
    await expect(cards).toHaveLength(2);
    await expect(cards[0]).toHaveTextContent("Launch planPage · +24 −0");
    await expect(cards[1]).toHaveTextContent("TasksCollection · +3 −1");
  },
};

/** Click the row to see the cards. */
export const FoldedCards: Story = {
  args: {
    text: "I added a date to each page.",
    files: ["launch-plan.md", "a-long-name.md", "one.md", "two.md", "three.md"].map((path) =>
      file(path, 2, 1),
    ),
  },
  play: async ({ canvasElement }) => {
    const row = within(canvasElement).getByRole("button", { name: /^5 pages/ });
    await expect(canvasElement.querySelector("[data-item-card]")).toBeNull();
    await userEvent.click(row);
    await expect(row).toHaveAttribute("aria-expanded", "true");
    await expect(canvasElement.querySelectorAll("[data-item-card]")).toHaveLength(5);
  },
};

/** The tooltip on hover, on keyboard focus, and on press and hold, which doesn't open the item. */
export const Tooltips: Story = {
  args: {
    text: "The timer reads its limit from [the code](src/timer.ts:3).",
    files: [file("src/timer.ts", 12, 4)],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const link = canvas.getByRole("link", { name: "the code" });
    const chip = canvas.getByRole("link", { name: /^timer\.ts/ });
    await userEvent.hover(link);
    const tooltip = await screen.findByRole("tooltip");
    await expect(tooltip).toHaveTextContent(
      "timer.tsprojects/site/src/timer.tsTypeScript · 4.2 kB · Today, 9:41",
    );
    await userEvent.unhover(link);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());

    fireEvent.pointerDown(link, { pointerType: "touch" });
    await screen.findByRole("tooltip");
    fireEvent.pointerUp(link, { pointerType: "touch" });
    fireEvent.click(link, { detail: 1 });
    await expect(openFile).not.toHaveBeenCalled();
    fireEvent.pointerDown(document.body);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());

    link.focus();
    await userEvent.tab();
    await expect(chip).toHaveFocus();
    await waitFor(() =>
      expect(screen.getByRole("tooltip")).toHaveTextContent("Today, 9:41 · +12 −4"),
    );
  },
};
