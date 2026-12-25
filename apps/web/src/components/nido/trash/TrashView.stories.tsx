import type { TrashListItem } from "@nido/core/content-contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { expect, userEvent, within } from "storybook/test";
import { withWorkspace } from "../../../../.storybook/story-router";
import { DeleteProvider } from "./DeleteProvider";
import { TrashView } from "./TrashView";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** The stories' "now": `beforeEach` holds the clock here, so time left can't tick during a test. */
const NOW = Date.parse("2026-12-13T10:00:00.000Z");
/** When an entry is deleted, counted from the stories' "now". */
const fromNow = (ms: number) => new Date(NOW + ms).toISOString();

/** Holds `Date.now()` and `new Date()` at `NOW` while a story runs, and lets the clock go after. */
const holdClock = () => {
  const RealDate = Date;
  globalThis.Date = new Proxy(RealDate, {
    construct: (target, args, newTarget) =>
      Reflect.construct(target, args.length === 0 ? [NOW] : args, newTarget),
    get: (target, key, receiver) =>
      key === "now" ? () => NOW : Reflect.get(target, key, receiver),
  });
  return () => {
    globalThis.Date = RealDate;
  };
};

const entry = (
  fields: Partial<TrashListItem> & Pick<TrashListItem, "id" | "name">,
): TrashListItem => ({
  path: `inbox/${fields.name}`,
  kind: "file",
  role: null,
  chat: null,
  trashedAt: "2026-12-06T09:14:00.000Z",
  expiresAt: fromNow(24 * DAY + 3 * HOUR),
  size: 184_000,
  items: null,
  pages: 0,
  projects: 0,
  damaged: false,
  ...fields,
});

/** Card 6A's rows, and card 26's damaged one last. */
const ENTRIES: TrashListItem[] = [
  entry({ id: "e1", name: "boarding-pass.pdf" }),
  entry({
    id: "e2",
    name: "receipts",
    kind: "container",
    size: 3_100_000,
    items: 4,
    expiresAt: fromNow(12 * DAY + 4 * HOUR),
  }),
  entry({
    id: "e3",
    name: "old-notes",
    path: "archive/old-notes",
    kind: "page",
    trashedAt: "2026-11-30T16:02:00.000Z",
    expiresAt: fromNow(4 * HOUR + 20 * MINUTE),
    size: 4_200,
  }),
  entry({
    id: "e4",
    name: "logo-v1.png",
    path: "projects/brand/logo-v1.png",
    trashedAt: "2026-11-10T11:30:00.000Z",
    expiresAt: fromNow(39 * MINUTE + 30_000),
    size: 96_000,
  }),
  entry({
    id: "e5",
    name: "garden",
    path: "projects/garden",
    kind: "page",
    role: "project",
    trashedAt: "2026-11-09T08:45:00.000Z",
    expiresAt: fromNow(-HOUR),
    size: 1_200_000,
  }),
  entry({
    id: "e6",
    name: "lost-notes.md",
    path: null,
    trashedAt: null,
    expiresAt: null,
    size: 2_800,
    damaged: true,
  }),
];

/** Card 38's rows under "Pages": a folder with Pages inside, two Pages and a Project. */
const PAGE_ENTRIES: TrashListItem[] = [
  entry({
    id: "p1",
    name: "receipts",
    kind: "container",
    size: 3_100_000,
    items: 6,
    pages: 2,
  }),
  entry({
    id: "p2",
    name: "old-notes",
    path: "archive/old-notes",
    kind: "page",
    trashedAt: "2026-11-30T16:02:00.000Z",
    size: 4_200,
  }),
  entry({
    id: "p3",
    name: "draft-letter",
    kind: "page",
    trashedAt: "2026-11-21T10:00:00.000Z",
    size: 2_800,
  }),
  entry({
    id: "p4",
    name: "garden",
    path: "projects/garden",
    kind: "page",
    role: "project",
    trashedAt: "2026-11-09T08:45:00.000Z",
    size: 1_200_000,
  }),
  entry({ id: "p5", name: "boarding-pass.pdf" }),
];

const answering = (entries: TrashListItem[], retention: unknown = "30-days") => ({
  demoHandlers: [
    http.get("/v1/nests/:nestId/trash", ({ params }) =>
      HttpResponse.json({ nestId: params.nestId, retention, entries }),
    ),
  ],
});

/** Items stay until deleted: no time left anywhere. */
const NEVER = answering(
  ENTRIES.map((item) => ({ ...item, expiresAt: null })),
  "never",
);

const meta = {
  title: "Nido/TrashView",
  component: TrashView,
  tags: ["autodocs"],
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "The Nest's trash in its Trash tab: how long items stay, then each entry's name, where it was, when it was trashed, its time left and its size, with Restore and the row's menu (Open in new tab, Restore, Delete), and Empty trash beside the title, which deletes only what's shown. The switch at its top shows everything (All) or what the Pages or Projects list's Trash holds, and stays when that list has nothing in the trash. A damaged entry shows Unknown and —. On phones each entry is its name with its location and time left under it. With Never, the first line says items stay and Time left isn't shown.",
      },
      story: { inline: false, height: "36rem" },
    },
    ...answering(ENTRIES),
  },
  beforeEach: holdClock,
  decorators: [
    (Story) => (
      <DeleteProvider>
        <Story />
      </DeleteProvider>
    ),
    withWorkspace,
    (Story) => (
      <div className="bg-canvas h-dvh">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof TrashView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The list loads behind the story's answers; a busy machine needs longer than the default. */
const loaded = { timeout: 5000 };
const dark = { globals: { theme: "dark" } };
const phone = { globals: { viewport: { value: "phone" } } };

export const Filled: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const table = await canvas.findByRole("table", { name: "Trash" }, loaded);
    await expect(within(table).getAllByRole("button", { name: /^Restore / })).toHaveLength(6);
    // Each Restore shows "Restore" and says which item to a screen reader.
    await expect(
      within(table).getByRole("button", { name: "Restore boarding-pass.pdf" }),
    ).toHaveTextContent(/^Restore$/);
    const lost = within(table)
      .getAllByRole("row")
      .find((row) => row.textContent?.includes("lost-notes.md"));
    await expect(lost).toHaveTextContent("Unknown");
    await expect(lost).toHaveTextContent("—");
    await expect(canvas.getByRole("button", { name: "Empty trash" })).toBeVisible();
    await expect(
      canvas.getByText("Items are deleted permanently after 30 days in the trash."),
    ).toBeVisible();
    await expect(
      within(table)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["Name", "Original location", "Date trashed", "Time left", "Size", ""]);
    // Days, hours, minutes and a time that's up, each short on screen.
    for (const text of ["13d", "5h", "40m", "Overdue"]) {
      await expect(within(table).getByText(text)).toBeVisible();
    }
  },
};
export const FilledDark: Story = { ...Filled, ...dark };

/** Never: the other first line, and no Time left column. */
export const Never: Story = {
  parameters: NEVER,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const table = await canvas.findByRole("table", { name: "Trash" }, loaded);
    await expect(canvas.getByText("Items stay in the trash until you delete them.")).toBeVisible();
    await expect(within(table).queryByRole("columnheader", { name: "Time left" })).toBeNull();
  },
};
export const NeverDark: Story = { ...Never, ...dark };

/** The row's menu: Open in new tab, then Restore and Delete. */
export const RowMenu: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const table = await canvas.findByRole("table", { name: "Trash" }, loaded);
    await userEvent.click(within(table).getAllByRole("button", { name: "More actions" })[0]!);
    const menu = await within(document.body).findByRole("menu", {}, loaded);
    await expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual(["Open in new tab", "Restore", "Delete"]);
  },
};
export const RowMenuDark: Story = { ...RowMenu, ...dark };

export const Phone: Story = {
  ...phone,
  play: async ({ canvasElement }) => {
    const list = await within(canvasElement).findByRole("list", { name: "Trash" }, loaded);
    // Each line is the location and the time left; a screen reader hears the time in words.
    await expect(list).toHaveTextContent(/projects \/ brand · 40m40 minutes left/);
    await expect(list).toHaveTextContent(/inbox · 13d13 days left/);
    await expect(list).toHaveTextContent(/projects · OverdueOverdue for deletion(?! left)/);
    await expect(within(list).getAllByRole("button", { name: /^Restore / })).toHaveLength(6);
    await expect(
      within(list).getByRole("button", { name: "Restore logo-v1.png" }),
    ).toHaveTextContent(/^Restore$/);
  },
};
export const PhoneDark: Story = { ...Phone, globals: { ...phone.globals, theme: "dark" } };

/** A location too long for a phone's line: it ends in an ellipsis, and the time left stays whole. */
export const PhoneLongLocation: Story = {
  ...phone,
  parameters: answering([
    entry({
      id: "e7",
      name: "logo-v2.png",
      path: "projects/brand/2026/spring-campaign/drafts/logo-v2.png",
      expiresAt: fromNow(39 * MINUTE + 30_000),
    }),
  ]),
  play: async ({ canvasElement }) => {
    const list = await within(canvasElement).findByRole("list", { name: "Trash" }, loaded);
    const time = list.querySelector<HTMLElement>("[data-time-left]");
    await expect(time).toHaveTextContent(/· 40m40 minutes left$/);
    const line = time!.parentElement!;
    const location = line.firstElementChild as HTMLElement;
    // The location is cut short, and the time left ends inside the line.
    await expect(location.scrollWidth).toBeGreaterThan(location.clientWidth);
    await expect(time!.getBoundingClientRect().right).toBeLessThanOrEqual(
      line.getBoundingClientRect().right + 0.5,
    );
  },
};
export const PhoneLongLocationDark: Story = {
  ...PhoneLongLocation,
  globals: { ...phone.globals, theme: "dark" },
};

/** Never on a phone: each entry's location alone. */
export const NeverPhone: Story = {
  ...phone,
  parameters: NEVER,
  play: async ({ canvasElement }) => {
    const list = await within(canvasElement).findByRole("list", { name: "Trash" }, loaded);
    await expect(list).toHaveTextContent("projects / brand");
    await expect(list).not.toHaveTextContent("left");
  },
};
export const NeverPhoneDark: Story = {
  ...NeverPhone,
  globals: { ...phone.globals, theme: "dark" },
};

export const Empty: Story = {
  parameters: answering([]),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("heading", { level: 1, name: "Trash is empty" }, loaded),
    ).toBeVisible();
    await expect(canvas.getByText("Items you move to trash show up here.")).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "Empty trash" })).toBeNull();
    await expect(canvas.getByRole("group", { name: "Filter trashed items" })).toBeVisible();
  },
};
export const EmptyDark: Story = { ...Empty, ...dark };
export const EmptyPhone: Story = { ...Empty, ...phone };

/** Opened from the Pages list's Trash row (cards 23A and 38): Pages, Projects and a folder with Pages inside. */
export const UnderPages: Story = {
  parameters: { address: "/trash?show=pages", ...answering(PAGE_ENTRIES) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const table = await canvas.findByRole("table", { name: "Trash" }, loaded);
    await expect(
      within(table)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["receipts", "old-notes", "draft-letter", "garden"]);
    const choices = within(canvas.getByRole("group", { name: "Filter trashed items" }));
    await expect(choices.getByRole("button", { name: "Pages" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  },
};
export const UnderPagesDark: Story = { ...UnderPages, ...dark };
export const UnderPagesPhone: Story = {
  ...phone,
  parameters: UnderPages.parameters,
  play: async ({ canvasElement }) => {
    const list = await within(canvasElement).findByRole("list", { name: "Trash" }, loaded);
    await expect(within(list).getAllByRole("listitem")).toHaveLength(4);
  },
};
export const UnderPagesPhoneDark: Story = {
  ...UnderPagesPhone,
  globals: { ...phone.globals, theme: "dark" },
};

/** The switch changes what the Trash shows: Projects, then All. */
export const Switching: Story = {
  parameters: answering(PAGE_ENTRIES),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const table = await canvas.findByRole("table", { name: "Trash" }, loaded);
    const choices = within(canvas.getByRole("group", { name: "Filter trashed items" }));
    await expect(choices.getByRole("button", { name: "All" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await userEvent.click(choices.getByRole("button", { name: "Projects" }));
    await expect(await within(table).findByRole("link", { name: "garden" })).toBeVisible();
    await expect(within(table).getAllByRole("link")).toHaveLength(1);
    await userEvent.click(choices.getByRole("button", { name: "All" }));
    await expect(
      await within(table).findByRole("link", { name: "boarding-pass.pdf" }),
    ).toBeVisible();
  },
};

/** Nothing under "Pages" (card 33): the message names the list, and the switch stays. */
export const NothingUnderPages: Story = {
  parameters: { address: "/trash?show=pages", ...answering([ENTRIES[0]!]) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("heading", { level: 1, name: "No Pages in the trash" }, loaded),
    ).toBeVisible();
    await expect(canvas.getByText("Pages you move to trash show up here.")).toBeVisible();
    await expect(canvas.getByRole("group", { name: "Filter trashed items" })).toBeVisible();
  },
};
export const NothingUnderPagesDark: Story = { ...NothingUnderPages, ...dark };
export const NothingUnderPagesPhone: Story = { ...NothingUnderPages, ...phone };

export const Loading: Story = {
  parameters: { demoState: "slow", demoHandlers: [] },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("status")).toHaveAccessibleName("Loading trash");
  },
};
export const LoadingDark: Story = { ...Loading, ...dark };

export const Failing: Story = {
  parameters: { demoState: "error", demoHandlers: [] },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole("alert", {}, loaded)).toHaveTextContent(
      "Unable to load this list of items in the trash.",
    );
  },
};

/** The trash folder is damaged: the API's sentence says what to do. */
export const Damaged: Story = {
  parameters: {
    demoHandlers: [
      http.get("/v1/nests/:nestId/trash", () =>
        HttpResponse.json(
          {
            error: {
              code: "trash-damaged",
              message:
                "Unable to list trash: this Nest's trash folder is damaged. To fix it, remove the file or link at `.nido/trash` in this Nest.",
            },
          },
          { status: 409 },
        ),
      ),
    ],
  },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole("alert", {}, loaded)).toHaveTextContent(
      "this Nest's trash folder is damaged",
    );
  },
};
export const DamagedDark: Story = { ...Damaged, ...dark };
