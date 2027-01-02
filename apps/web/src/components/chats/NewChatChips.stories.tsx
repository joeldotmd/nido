import { sameChoice } from "@nido/chats/client";
import type { AgentOptionsAnswer, RecentChoice } from "@nido/chats/contract";
import { AgentMenu, FolderChip, MessageBox } from "@nido/chats/screens";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useRef, useState } from "react";
import { agentLogos } from "@/assets/agent-logos/agent-logos";
import { PHONE } from "../nido/new-item/NewItemButton";
import { useMediaQuery } from "../nido/use-media-query";
import { expect, fn, screen, userEvent, waitFor, within } from "storybook/test";

const recent = ["~/code/shop-web", "~/code/api", "~/nido/nests/personal/projects/software-project"];

const adapter = {
  state: "installed" as const,
  version: "1.0.0",
  listedVersion: "1.0.0",
  installedAt: null,
  askedBy: null,
};

const notInstalled = { ...adapter, state: "not-installed" as const, version: null };

const agents = [
  {
    id: "fake",
    name: "Fake agent",
    programName: "Fake agent",
    version: "1.0.0",
    status: "ready" as const,
    adapter,
    logo: null,
  },
  {
    id: "claude-code",
    name: "Claude Agent",
    programName: "Claude Code",
    version: null,
    status: "not-installed" as const,
    adapter: notInstalled,
    logo: agentLogos["claude-code"] ?? null,
  },
];

const levels = [
  { id: "low", name: "Low" },
  { id: "medium", name: "Medium" },
  { id: "high", name: "High" },
];

const agentOptions: AgentOptionsAnswer = {
  model: "sonnet",
  models: [
    { id: "sonnet", name: "Sonnet", description: null, efforts: levels, defaultEffort: "medium" },
    { id: "haiku", name: "Haiku", description: null, efforts: levels, defaultEffort: "low" },
    { id: "mini", name: "Mini", description: null, efforts: [], defaultEffort: null },
  ],
  mode: null,
  modes: [],
  recent: [
    { agent: "fake", model: "sonnet", effort: "medium" },
    { agent: "fake", model: "haiku", effort: "high" },
    { agent: "fake", model: "mini", effort: null },
  ],
};

/** The agent chip and the model button share the same choice. */
function Chips({
  existingChat = false,
  folder: startFolder,
  onCheck,
  options,
  otherOptions = null,
  startFavorites = [],
  onChoose,
}: {
  /** An existing chat has only the model button, and its agent stays the same. */
  existingChat?: boolean;
  folder: string | null;
  onCheck(path: string): Promise<string>;
  /** Models and recent choices for the installed agent. */
  options: AgentOptionsAnswer;
  /** The saved options for the agent that isn't installed. */
  otherOptions?: AgentOptionsAnswer | null;
  startFavorites?: RecentChoice[] | "failed";
  onChoose(choice: RecentChoice): void;
}) {
  const [folder, setFolder] = useState(startFolder);
  const [choice, setChoice] = useState<RecentChoice>({ agent: "fake", model: null, effort: null });
  const [favorites, setFavorites] = useState<readonly RecentChoice[] | "failed">(startFavorites);
  const [text, setText] = useState("");
  const phone = useMediaQuery(PHONE);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const menu = {
    agents,
    choice,
    fixedAgent: existingChat,
    nothingChosen: choice.agent === "fake" && choice.model === null && choice.effort === null,
    optionsOf: (agent: string) => (agent === "fake" ? options : otherOptions),
    progress: () => ({ kind: "none" as const }),
    favorites,
    onFavorite: (next: RecentChoice, saved: boolean) =>
      setFavorites((all) => {
        if (all === "failed") return all;
        const others = all.filter((each) => !sameChoice(each, next));
        return saved ? [...others, next] : others;
      }),
    onChange: (next: RecentChoice) => {
      setChoice(next);
      onChoose(next);
    },
    onInstall: () => {},
    onCancel: () => {},
    phone,
    afterClose: () => boxRef.current?.focus(),
  };
  return (
    <div className="flex flex-col gap-1.5">
      {existingChat ? null : (
        <div className="flex flex-wrap items-center gap-1">
          <FolderChip folder={folder} recent={recent} onChange={setFolder} onCheck={onCheck} />
          <AgentMenu {...menu} />
        </div>
      )}
      <MessageBox
        ref={boxRef}
        text={text}
        onTextChange={setText}
        placeholder="Message Fake agent"
        working={false}
        picker={<AgentMenu {...menu} button="model" />}
        onSend={async () => {}}
        onStop={() => {}}
      />
    </div>
  );
}

const meta = {
  title: "Chats/NewChatChips",
  tags: ["autodocs"],
  component: Chips,
  parameters: {
    docs: {
      description: {
        component:
          "Use the chips above the message box to choose a folder and an agent. The star beside the current model saves the agent, model, and effort level together, and the star before the agent logos opens Favorites. In an existing chat, the model button opens the same menu with only the chat's agent and its favorites.",
      },
    },
  },
  decorators: [
    (Story) => (
      <div className="mx-auto flex min-h-[640px] w-full max-w-[768px] flex-col justify-end px-5 py-6 max-sm:px-4">
        <Story />
      </div>
    ),
  ],
  args: {
    folder: "~/code/shop-web",
    options: agentOptions,
    onChoose: fn(),
    onCheck: fn(async (path: string) => {
      if (!path.startsWith("~") && !path.startsWith("/")) {
        throw new Error("Folder not found.");
      }
      return path;
    }),
  },
} satisfies Meta<typeof Chips>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A folder chosen: its name, and its whole path for a screen reader. */
export const WithFolder: Story = {
  play: async ({ canvasElement }) => {
    const chip = within(canvasElement).getByRole("button", { name: "Folder: ~/code/shop-web" });
    await expect(chip).toHaveTextContent("shop-web");
    await userEvent.click(chip);
    const menu = within(await screen.findByRole("menu"));
    await expect(menu.getAllByRole("menuitemradio")).toHaveLength(recent.length);
    await userEvent.click(menu.getByRole("menuitemradio", { name: /^api/ }));
    await expect(
      await within(canvasElement).findByRole("button", { name: "Folder: ~/code/api" }),
    ).toBeInTheDocument();
  },
};

/** No folder yet: the chip reads "Choose folder"; a typed path the server refuses says why. */
export const ChooseFolder: Story = {
  args: { folder: null },
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Choose folder" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Choose folder…" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Choose folder" }));
    const field = dialog.getByRole("textbox", { name: "Path" });
    // The path goes in as typed: focus stays in the field once the menu has closed.
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await new Promise((settled) => setTimeout(settled, 400));
    await expect(field).toHaveFocus();
    await userEvent.keyboard("code{Enter}");
    await expect(await dialog.findByRole("alert")).toHaveTextContent("Folder not found.");
    await userEvent.clear(field);
    await userEvent.type(field, "~/code/notes{Enter}");
    await expect(args.onCheck).toHaveBeenLastCalledWith("~/code/notes");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await expect(
      within(canvasElement).getByRole("button", { name: "Folder: ~/code/notes" }),
    ).toHaveTextContent("notes");
  },
};

/** Leaving the dialog, by Escape or its Close, gives focus back to the folder chip. */
export const ChooseFolderCancelled: Story = {
  args: { folder: null },
  play: async ({ canvasElement }) => {
    const chip = within(canvasElement).getByRole("button", { name: "Choose folder" });
    for (const leave of ["escape", "close"] as const) {
      await userEvent.click(chip);
      await userEvent.click(await screen.findByRole("menuitem", { name: "Choose folder…" }));
      const dialog = within(await screen.findByRole("dialog", { name: "Choose folder" }));
      await waitFor(() => expect(dialog.getByRole("textbox", { name: "Path" })).toHaveFocus());
      if (leave === "escape") await userEvent.keyboard("{Escape}");
      else await userEvent.click(dialog.getByRole("button", { name: "Close" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() => expect(chip).toHaveFocus());
    }
  },
};

/** Every agent's logo, the one not installed on a dimmed tile; picking it shows its install row. */
export const Agents: Story = {
  play: async ({ canvasElement }) => {
    const chip = within(canvasElement).getByRole("button", { name: "Agent and model" });
    await expect(chip).toHaveTextContent("Fake agent");
    await userEvent.click(chip);
    const menu = within(await screen.findByRole("dialog", { name: "Agent and model" }));
    const fake = menu.getByRole("button", { name: "Fake agent" });
    await expect(fake).toHaveAttribute("aria-pressed", "true");
    await expect(fake).toHaveAccessibleDescription("Installed");
    const other = menu.getByRole("button", { name: "Claude Agent" });
    await expect(other).toHaveAccessibleDescription("Not installed");
    // Not installed shows on the tile; the logo is the owner's file, never faded or filtered.
    const tile = other.querySelector('[data-slot="agent-tile"]');
    await expect(tile).toHaveAttribute("data-dimmed", "true");
    const logo = [...other.querySelectorAll("img")].find((image) => image.checkVisibility());
    if (logo === undefined) throw new Error("No logo shows.");
    await expect(logo.getAttribute("src")).toBe(agentLogos["claude-code"]?.light);
    // Up to the logo's button: the menu itself fades in as it opens.
    for (
      let at: Element | null = logo;
      at !== null && at !== other.parentElement;
      at = at.parentElement
    ) {
      const style = getComputedStyle(at);
      await expect([style.opacity, style.filter, style.mixBlendMode]).toEqual([
        "1",
        "none",
        "normal",
      ]);
    }
    await userEvent.click(other);
    await expect(menu.getByRole("button", { name: "Install" })).toBeVisible();
    await expect(
      menu.getByText("Install Claude Code on this computer to use in Chats."),
    ).toBeVisible();
    // The install prompt replaces the model list. Recent choices stay visible.
    await expect(menu.getByRole("group", { name: "Recent" })).toBeVisible();
    await expect(menu.queryByRole("group", { name: "Model" })).toBeNull();
    // The chip keeps the installed agent until the other is installed.
    await expect(chip).toHaveTextContent("Fake agent");
  },
};

const openMenu = async (canvasElement: HTMLElement) => {
  await userEvent.click(within(canvasElement).getByRole("button", { name: "Agent and model" }));
  const menu = await screen.findByRole("dialog", { name: "Agent and model" });
  // findByRole can find the menu before it fades in.
  await waitFor(() => expect(menu).toBeVisible());
  return within(menu);
};

/** Save two effort levels for one model, then choose and remove the first favorite. */
export const Favorites: Story = {
  play: async ({ canvasElement, args }) => {
    let menu = await openMenu(canvasElement);
    const all = () => menu.getByRole("button", { name: "Favorites" });
    await userEvent.click(all());
    await expect(all()).toHaveAttribute("aria-pressed", "true");
    await expect(menu.getByRole("button", { name: "Fake agent" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await expect(menu.getByText("No favorites yet")).toBeVisible();
    await expect(menu.queryByRole("group", { name: "Model" })).toBeNull();

    await userEvent.click(menu.getByRole("button", { name: "Fake agent" }));
    await userEvent.click(menu.getByRole("button", { name: "Add to favorites" }));
    await expect(menu.getByRole("button", { name: "Remove from favorites" })).toHaveFocus();
    const effort = menu.getByRole("slider", { name: "Effort" });
    effort.focus();
    await userEvent.keyboard("{ArrowRight}");
    await userEvent.click(menu.getByRole("button", { name: "Add to favorites" }));
    await userEvent.click(all());
    const rows = () =>
      within(menu.getByRole("group", { name: "Favorites" })).getAllByRole("button");
    await expect(rows().map((row) => row.textContent)).toEqual([
      "Fake agent · Sonnet · Medium",
      "Fake agent · Sonnet · High",
    ]);
    await expect(rows().map((row) => row.getAttribute("aria-pressed"))).toEqual(["false", "true"]);

    await userEvent.click(rows()[0]!);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await expect(args.onChoose).toHaveBeenLastCalledWith({
      agent: "fake",
      model: "sonnet",
      effort: "medium",
    });
    // The current choice is a favorite, so the menu opens on Favorites.
    menu = await openMenu(canvasElement);
    await expect(all()).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(menu.getByRole("button", { name: "Fake agent" }));
    await userEvent.click(menu.getByRole("button", { name: "Remove from favorites" }));
    await userEvent.click(all());
    await expect(rows()).toHaveLength(1);
  },
};

/** Choosing a favorite marked "Not installed" shows how to install the agent. */
export const FavoriteNotInstalled: Story = {
  args: {
    otherOptions: agentOptions,
    startFavorites: [
      { agent: "fake", model: "haiku", effort: "low" },
      { agent: "claude-code", model: "sonnet", effort: "high" },
      { agent: "fake", model: "gone", effort: null },
    ],
  },
  play: async ({ canvasElement, args }) => {
    const menu = await openMenu(canvasElement);
    await userEvent.click(menu.getByRole("button", { name: "Favorites" }));
    const rows = within(menu.getByRole("group", { name: "Favorites" })).getAllByRole("button");
    // The third favorite refers to a model the agent no longer lists.
    await expect(rows).toHaveLength(2);
    await expect(rows[0]).not.toHaveAccessibleDescription();
    await expect(rows[1]).toHaveAccessibleName("Claude Agent · Sonnet · High");
    await expect(rows[1]).toHaveAccessibleDescription("Not installed");
    await userEvent.click(rows[1]!);
    await expect(menu.getByRole("button", { name: "Install" })).toBeVisible();
    await expect(menu.getByRole("button", { name: "Claude Agent" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(screen.getByRole("dialog", { name: "Agent and model" })).toContainElement(
      document.activeElement as HTMLElement,
    );
    await expect(args.onChoose).not.toHaveBeenCalled();
  },
};

const bothAgentsFavorites: RecentChoice[] = [
  { agent: "fake", model: "haiku", effort: "low" },
  { agent: "claude-code", model: "sonnet", effort: "high" },
];

const expectView = async (
  menu: Awaited<ReturnType<typeof openMenu>>,
  view: "Favorites" | "Model",
) => {
  const other = view === "Model" ? "Favorites" : "Model";
  await expect(menu.getByRole("group", { name: view })).toBeVisible();
  await expect(menu.queryByRole("group", { name: other })).toBeNull();
  await expect(menu.getByRole("button", { name: "Favorites" })).toHaveAttribute(
    "aria-pressed",
    String(view === "Favorites"),
  );
  await expect(menu.getByRole("button", { name: "Fake agent" })).toHaveAttribute(
    "aria-pressed",
    String(view === "Model"),
  );
};

const closeMenu = async () => {
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
};

/** Focus starts on the menu itself, so no button's tooltip opens with it. */
const expectMenuFocus = async () => {
  const dialog = screen.getByRole("dialog", { name: "Agent and model" });
  await waitFor(() => expect(dialog).toContainElement(document.activeElement as HTMLElement));
  await expect(document.activeElement).toHaveAttribute("tabindex", "-1");
};

const openModelMenu = async (canvasElement: HTMLElement) => {
  const canvas = within(canvasElement);
  await userEvent.click(canvas.getByRole("textbox", { name: "Message Fake agent" }));
  await userEvent.click(await canvas.findByRole("button", { name: /^Model: / }));
  const menu = await screen.findByRole("dialog", { name: "Agent and model" });
  await waitFor(() => expect(menu).toBeVisible());
  return within(menu);
};

/**
 * A new chat's menu opens on Favorites until you choose a model. After that, it opens on
 * Favorites only if the chosen model is one of them.
 */
export const OpensOnFavorites: Story = {
  args: { otherOptions: agentOptions, startFavorites: bothAgentsFavorites },
  play: async ({ canvasElement }) => {
    let menu = await openMenu(canvasElement);
    await expectView(menu, "Favorites");
    await userEvent.click(menu.getByRole("button", { name: "Fake agent" }));
    await expectView(menu, "Model");
    await userEvent.click(menu.getByRole("button", { name: "Mini" }));
    await closeMenu();
    // Mini isn't a favorite.
    menu = await openMenu(canvasElement);
    await expectView(menu, "Model");
    await userEvent.click(menu.getByRole("button", { name: "Favorites" }));
    await userEvent.click(menu.getByRole("button", { name: "Fake agent · Haiku · Low" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await expectView(await openModelMenu(canvasElement), "Favorites");
  },
};

/** On phones, the sheet opens on Favorites too. */
export const OpensOnFavoritesOnPhone: Story = {
  ...OpensOnFavorites,
  globals: { viewport: { value: "phone" } },
};

/** If none of the saved favorites can be used, a new chat's menu opens on the models. */
export const OpensOnModels: Story = {
  args: { startFavorites: [{ agent: "fake", model: "gone", effort: null }] },
  play: async ({ canvasElement }) => {
    await expectView(await openMenu(canvasElement), "Model");
  },
};

/**
 * An existing chat's menu always opens on the models, even when the current one is a
 * favorite. The star lists only the favorites of the chat's agent.
 */
export const ExistingChat: Story = {
  args: {
    existingChat: true,
    otherOptions: agentOptions,
    startFavorites: bothAgentsFavorites,
  },
  play: async ({ canvasElement, args }) => {
    let menu = await openModelMenu(canvasElement);
    await expectView(menu, "Model");
    await expect(menu.queryByRole("button", { name: "Claude Agent" })).toBeNull();
    const star = () => menu.getByRole("button", { name: "Favorites" });
    await expectMenuFocus();
    await closeMenu();

    menu = await openModelMenu(canvasElement);
    await expectMenuFocus();
    await userEvent.tab();
    await expect(star()).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expectView(menu, "Favorites");
    const rows = within(menu.getByRole("group", { name: "Favorites" })).getAllByRole("button");
    await expect(rows.map((row) => row.textContent)).toEqual(["Fake agent · Haiku · Low"]);
    await userEvent.tab();
    await expect(menu.getByRole("button", { name: "Fake agent" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expectView(menu, "Model");

    await userEvent.click(star());
    await userEvent.click(menu.getByRole("button", { name: "Fake agent · Haiku · Low" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await expect(args.onChoose).toHaveBeenLastCalledWith({
      agent: "fake",
      model: "haiku",
      effort: "low",
    });
    menu = await openModelMenu(canvasElement);
    await expectView(menu, "Model");
    await expect(menu.getByRole("button", { name: "Remove from favorites" })).toBeVisible();
  },
};

/** On phones, an existing chat shows the same row in the sheet. */
export const ExistingChatOnPhone: Story = {
  args: ExistingChat.args,
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement }) => {
    const menu = await openModelMenu(canvasElement);
    await expect(screen.getByRole("dialog")).toHaveAttribute("data-slot", "sheet-content");
    await expectView(menu, "Model");
    await expect(menu.queryByRole("button", { name: "Claude Agent" })).toBeNull();
    await userEvent.click(menu.getByRole("button", { name: "Favorites" }));
    await expectView(menu, "Favorites");
    await userEvent.click(menu.getByRole("button", { name: "Fake agent" }));
    await expectView(menu, "Model");
  },
};

/** Favorites of other agents don't count in an existing chat. */
export const ExistingChatWithoutFavorites: Story = {
  args: {
    existingChat: true,
    otherOptions: agentOptions,
    startFavorites: [{ agent: "claude-code", model: "sonnet", effort: "high" }],
  },
  play: async ({ canvasElement }) => {
    const menu = await openModelMenu(canvasElement);
    await userEvent.click(menu.getByRole("button", { name: "Favorites" }));
    await expect(menu.getByText("No favorites yet")).toBeVisible();
    await userEvent.click(menu.getByRole("button", { name: "Fake agent" }));
    await expectView(menu, "Model");
  },
};

/** A favorite stays saved even when the agent lists no models. */
export const FavoritesWithoutModels: Story = {
  args: {
    options: { ...agentOptions, models: [], recent: [] },
    startFavorites: [{ agent: "fake", model: "haiku", effort: "low" }],
  },
  play: async ({ canvasElement }) => {
    const menu = await openMenu(canvasElement);
    await userEvent.click(menu.getByRole("button", { name: "Favorites" }));
    await expect(menu.getByRole("group", { name: "Favorites" })).toHaveTextContent(
      "No favorites available.",
    );
    await expect(menu.queryByText("No favorites yet")).toBeNull();
  },
};

/** Both stars stay visible when Favorites can’t load the list. */
export const FavoritesNotLoaded: Story = {
  args: { startFavorites: "failed" },
  play: async ({ canvasElement }) => {
    const menu = await openMenu(canvasElement);
    await expect(menu.getByRole("button", { name: "Add to favorites" })).toBeVisible();
    await userEvent.click(menu.getByRole("button", { name: "Favorites" }));
    await expect(menu.getByRole("group", { name: "Favorites" })).toHaveTextContent(
      "Favorites not loaded.",
    );
  },
};

const manyModels: AgentOptionsAnswer = {
  ...agentOptions,
  model: "default",
  models: [
    "Default (recommended)",
    "Opus 5.6",
    "Opus 5.5",
    "Sonnet 5.5",
    "Sonnet 5",
    "Haiku 5.5",
    "Haiku 4.5",
  ].map((name, at) => ({
    id: at === 0 ? "default" : name,
    name,
    description: null,
    efforts: levels,
    defaultEffort: "medium",
  })),
  recent: [],
};

const modelNames = (menu: Awaited<ReturnType<typeof openMenu>>) =>
  within(menu.getByRole("group", { name: "Model" }))
    .getAllByRole("button")
    .filter((row) => row.ariaLabel === null)
    .map((row) => row.textContent);

/** More models reveals older versions. Reopening the menu hides all but the chosen one. */
export const MoreModels: Story = {
  args: { options: manyModels },
  play: async ({ canvasElement, args }) => {
    const menu = await openMenu(canvasElement);
    const top = ["Default (recommended)", "Opus 5.6", "Sonnet 5.5", "Haiku 5.5"];
    await expect(modelNames(menu)).toEqual([...top, "More models"]);
    const more = menu.getByRole("button", { name: "More models" });
    await expect(more).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(more);
    await expect(more).toHaveAttribute("aria-expanded", "true");
    await expect(modelNames(menu)).toEqual([
      ...top,
      "More models",
      "Opus 5.5",
      "Sonnet 5",
      "Haiku 4.5",
    ]);
    await userEvent.click(menu.getByRole("button", { name: "Sonnet 5" }));
    await expect(args.onChoose).toHaveBeenLastCalledWith({
      agent: "fake",
      model: "Sonnet 5",
      effort: null,
    });
    // Sonnet 5 keeps keyboard focus as it moves above More models.
    const withSonnet = [...top.slice(0, 3), "Sonnet 5", "Haiku 5.5", "More models"];
    await expect(modelNames(menu)).toEqual([...withSonnet, "Opus 5.5", "Haiku 4.5"]);
    await expect(menu.getByRole("button", { name: "Sonnet 5" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await expect(modelNames(await openMenu(canvasElement))).toEqual(withSonnet);
  },
};

/** On phones, More models shows older versions in the same menu. */
export const MoreModelsOnPhone: Story = {
  args: { options: manyModels },
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement }) => {
    const menu = await openMenu(canvasElement);
    await userEvent.click(menu.getByRole("button", { name: "More models" }));
    await expect(modelNames(menu)).toHaveLength(8);
  },
};

/** The menu lists recent choices above the models. A check marks the current model. */
export const Models: Story = {
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Agent and model" }));
    const menu = within(await screen.findByRole("dialog", { name: "Agent and model" }));
    const models = within(menu.getByRole("group", { name: "Model" }));
    await expect(
      models.getAllByRole("button").map((row) => row.ariaLabel ?? row.textContent),
    ).toEqual(["Sonnet", "Add to favorites", "Haiku", "Mini"]);
    await expect(models.getByRole("button", { name: "Sonnet" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    // Recent excludes the current choice, even when it matches the defaults.
    const recentRows = within(menu.getByRole("group", { name: "Recent" }));
    await expect(recentRows.getAllByRole("button").map((row) => row.textContent)).toEqual([
      "Fake agent · Haiku · High",
      "Fake agent · Mini",
    ]);
    await userEvent.click(recentRows.getByRole("button", { name: "Fake agent · Haiku · High" }));
    await expect(args.onChoose).toHaveBeenLastCalledWith({
      agent: "fake",
      model: "haiku",
      effort: "high",
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  },
};

/** The slider starts at the model's default effort. Changing the level leaves the menu open. */
export const Effort: Story = {
  play: async ({ canvasElement, args }) => {
    const button = within(canvasElement).getByRole("button", { name: "Agent and model" });
    await userEvent.click(button);
    const menu = within(await screen.findByRole("dialog", { name: "Agent and model" }));
    const slider = await menu.findByRole("slider", { name: "Effort" });
    await expect(slider).toHaveAttribute("aria-valuetext", "Medium");
    slider.focus();
    await userEvent.keyboard("{ArrowRight}");
    await expect(slider).toHaveAttribute("aria-valuetext", "High");
    await expect(args.onChoose).toHaveBeenLastCalledWith({
      agent: "fake",
      model: "sonnet",
      effort: "high",
    });
    await expect(slider).toHaveFocus();
    // Mini has no effort levels, so only the Effort row disappears.
    await userEvent.click(menu.getByRole("button", { name: "Mini" }));
    await waitFor(() => expect(menu.queryByRole("group", { name: "Effort" })).toBeNull());
    await expect(menu.getByRole("group", { name: "Model" })).toBeVisible();
  },
};

/** The taller track on phones makes the slider easier to drag. */
export const EffortOnPhone: Story = {
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Agent and model" }));
    const sheet = await screen.findByRole("dialog", { name: "Agent and model" });
    await expect(await within(sheet).findByRole("slider", { name: "Effort" })).toHaveAttribute(
      "aria-valuetext",
      "Medium",
    );
    const thumb = sheet.querySelector('[data-slot="slider-thumb"]');
    await expect(thumb?.clientHeight).toBe(40);
  },
};

/**
 * Picking a model leaves the menu open and the empty box expanded.
 * On desktop, Escape closes the menu and focuses the message field.
 */
export const ModelPill: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("button", { name: /^Model/ })).toBeNull();
    await userEvent.click(canvas.getByRole("textbox", { name: "Message Fake agent" }));
    const pill = await canvas.findByRole("button", { name: "Model: Sonnet" });
    await userEvent.click(pill);
    const menu = within(await screen.findByRole("dialog", { name: "Agent and model" }));
    await expectMenuFocus();
    await expect(pill).toBeVisible();
    await userEvent.click(menu.getByRole("button", { name: "Mini" }));
    await expect(args.onChoose).toHaveBeenLastCalledWith({
      agent: "fake",
      model: "mini",
      effort: null,
    });
    await expect(canvas.getByRole("button", { name: "Model: Mini" })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(canvas.getByRole("textbox", { name: "Message Fake agent" })).toHaveFocus(),
    );
  },
};

/** On phones, focus returns to the model button after the sheet closes. */
export const ModelPillOnPhone: Story = {
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("textbox", { name: "Message Fake agent" }));
    await userEvent.click(await canvas.findByRole("button", { name: "Model: Sonnet" }));
    const sheet = await screen.findByRole("dialog", { name: "Agent and model" });
    await expect(sheet).toHaveAttribute("data-slot", "sheet-content");
    await userEvent.click(within(sheet).getByRole("button", { name: "Haiku" }));
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(canvas.getByRole("button", { name: "Model: Haiku" })).toHaveFocus());
  },
};

/** With no models or recent choices, the menu shows only agents and the box has no model button. */
export const NoModelsYet: Story = {
  args: { options: { model: null, models: [], mode: null, modes: [], recent: [] } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("textbox", { name: "Message Fake agent" }));
    await expect(canvas.queryByRole("button", { name: /^Model/ })).toBeNull();
    await userEvent.click(canvas.getByRole("button", { name: "Agent and model" }));
    const menu = within(await screen.findByRole("dialog", { name: "Agent and model" }));
    await expect(menu.queryByRole("group")).toBeNull();
    // Picking an agent with no models closes the menu.
    await userEvent.click(menu.getByRole("button", { name: "Fake agent" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  },
};

/**
 * On desktop, Escape, a click on empty space, or a recent choice returns focus to the
 * message field. Clicking another control leaves focus there.
 */
export const AgentMenuFocus: Story = {
  play: async ({ canvasElement }) => {
    const chip = within(canvasElement).getByRole("button", { name: "Agent and model" });
    const field = within(canvasElement).getByRole("textbox", { name: "Message Fake agent" });
    for (const leave of ["escape", "outside", "recent"] as const) {
      chip.focus();
      await userEvent.keyboard("{Enter}");
      const menu = within(await screen.findByRole("dialog", { name: "Agent and model" }));
      await expectMenuFocus();
      if (leave === "escape") await userEvent.keyboard("{Escape}");
      else if (leave === "outside") await userEvent.click(canvasElement);
      else {
        const recent = within(menu.getByRole("group", { name: "Recent" }));
        await userEvent.click(recent.getAllByRole("button")[0]!);
      }
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() => expect(field).toHaveFocus());
    }
  },
};

/** On a phone the agent menu is a sheet from the bottom; closing it gives focus back to the chip. */
export const AgentsOnPhone: Story = {
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement }) => {
    const chip = within(canvasElement).getByRole("button", { name: "Agent and model" });
    await userEvent.click(chip);
    const sheet = await screen.findByRole("dialog", { name: "Agent and model" });
    await expect(sheet).toHaveAttribute("data-slot", "sheet-content");
    const menu = within(sheet);
    await userEvent.click(menu.getByRole("button", { name: "Claude Agent" }));
    await expect(menu.getByRole("button", { name: "Install" })).toBeVisible();
    const box = sheet.getBoundingClientRect();
    await expect(box.left).toBe(0);
    await expect(box.right).toBe(window.innerWidth);
    await expect(Math.round(box.bottom)).toBe(window.innerHeight);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(chip).toHaveFocus());
    // Picking a model leaves the sheet open. Escape returns focus to the chip.
    await userEvent.click(chip);
    const again = within(await screen.findByRole("dialog", { name: "Agent and model" }));
    await userEvent.click(again.getByRole("button", { name: "Fake agent" }));
    await userEvent.click(again.getByRole("button", { name: "Mini" }));
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(chip).toHaveFocus());
  },
};
