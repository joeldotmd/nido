import { AgentMenu, FolderChip } from "@nido/chats/screens";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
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

/** Both chips over a new chat's box, holding what was chosen. */
function Chips({
  folder: startFolder,
  onCheck,
}: {
  folder: string | null;
  onCheck(path: string): Promise<string>;
}) {
  const [folder, setFolder] = useState(startFolder);
  const [agent, setAgent] = useState("fake");
  const phone = useMediaQuery(PHONE);
  return (
    <div className="flex flex-wrap items-center gap-1">
      <FolderChip folder={folder} recent={recent} onChange={setFolder} onCheck={onCheck} />
      <AgentMenu
        agents={agents}
        agent={agent}
        progress={() => ({ kind: "none" })}
        onChange={setAgent}
        onInstall={() => {}}
        onCancel={() => {}}
        phone={phone}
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
          'The two chips over a new chat\'s box (`FolderChip` and `AgentMenu`). The folder chip shows the folder\'s name, or "Choose folder" while there\'s none, and opens a menu headed "Folder" with the folders chats worked in lately, each with its path, then "Choose folder…": a dialog with one path field, which the server checks before the folder is taken. The agent chip shows the agent\'s logo and name and opens every agent\'s logo in a row, on a dimmed tile when not installed; picking one of those shows its install row under the logos.',
      },
    },
  },
  decorators: [
    (Story) => (
      <div className="mx-auto w-full max-w-[768px] px-5 py-6 max-sm:px-4">
        <Story />
      </div>
    ),
  ],
  args: {
    folder: "~/code/shop-web",
    onCheck: fn(async (path: string) => {
      if (!path.startsWith("~") && !path.startsWith("/")) {
        throw new Error("There's no folder at that path.");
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
    await expect(await dialog.findByRole("alert")).toHaveTextContent(
      "There's no folder at that path.",
    );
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
    // The chip keeps the installed agent until the other is installed.
    await expect(chip).toHaveTextContent("Fake agent");
  },
};

/** Closing the agent menu, by Escape or by picking an agent, gives focus back to the chip. */
export const AgentMenuFocus: Story = {
  play: async ({ canvasElement }) => {
    const chip = within(canvasElement).getByRole("button", { name: "Agent and model" });
    for (const leave of ["escape", "pick"] as const) {
      chip.focus();
      await userEvent.keyboard("{Enter}");
      const menu = within(await screen.findByRole("dialog", { name: "Agent and model" }));
      await waitFor(() => expect(menu.getByRole("button", { name: "Fake agent" })).toHaveFocus());
      // The first Escape closes the logo's name, the second the menu.
      if (leave === "escape") await userEvent.keyboard("{Escape}{Escape}");
      else await userEvent.keyboard("{Enter}");
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await expect(chip).toHaveFocus();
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
    // Picking an installed agent closes it too, with the focus on the chip.
    await userEvent.click(chip);
    const again = within(await screen.findByRole("dialog", { name: "Agent and model" }));
    await userEvent.click(again.getByRole("button", { name: "Fake agent" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(chip).toHaveFocus());
  },
};
