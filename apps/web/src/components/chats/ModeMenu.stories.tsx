import type { AgentMode } from "@nido/chats/contract";
import { bypassingWords } from "@nido/chats/client";
import { MessageBox, ModeMenu } from "@nido/chats/screens";
import { Button } from "@nido/ui";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useRef, useState } from "react";
import { expect, fn, screen, userEvent, waitFor, within } from "storybook/test";
import { PHONE } from "../nido/new-item/NewItemButton";
import { useMediaQuery } from "../nido/use-media-query";

const mode = (id: string, name: string, description: string | null, risky = false): AgentMode => ({
  id,
  name,
  description,
  risky,
});
const modes = [
  mode("default", "Standard", "Asks before running commands"),
  mode("acceptEdits", "Accept edits", "Edits files without asking"),
  mode("plan", "Plan", "Makes a plan for you to approve"),
  mode("auto", "Auto", "Asks only when needed"),
  mode("bypassPermissions", "Bypass permissions", "Runs almost everything without asking", true),
];

/** The model button here only shows where the mode button sits. */
function BoxWithMode({
  modes,
  start,
  text: startText,
  onPick,
}: {
  modes: readonly AgentMode[];
  start: string | null;
  text: string;
  onPick(mode: string, allow: boolean): void;
}) {
  const [text, setText] = useState(startText);
  const [id, setId] = useState(start);
  const [allowed, setAllowed] = useState(false);
  const phone = useMediaQuery(PHONE);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const current = modes.find((each) => each.id === id) ?? null;
  return (
    <MessageBox
      ref={boxRef}
      text={text}
      onTextChange={setText}
      placeholder="Message Claude Agent"
      working={false}
      picker={
        <>
          <Button variant="ghost" className="bg-foreground/8 rounded-full">
            Opus 5.6
          </Button>
          <ModeMenu
            modes={modes}
            mode={current}
            allowed={allowed}
            onChange={(next, allow) => {
              setId(next.id);
              if (allow) setAllowed(true);
              onPick(next.id, allow);
            }}
            shortcut="Shift+Tab"
            phone={phone}
            afterClose={() => boxRef.current?.focus()}
          />
        </>
      }
      notice={current?.risky ? bypassingWords("Claude") : null}
      onSend={async () => {}}
      onStop={() => {}}
    />
  );
}

const meta = {
  title: "Chats/ModeMenu",
  tags: ["autodocs"],
  component: BoxWithMode,
  parameters: {
    docs: {
      description: {
        component:
          "Choose how often the agent asks for permission. On desktop, the menu opens above the button. On phones, a sheet opens from the bottom. Bypass permissions requires approval once per chat.",
      },
    },
  },
  decorators: [
    (Story) => (
      <div className="mx-auto flex min-h-[480px] w-full max-w-[768px] flex-col justify-end px-5 py-6 max-sm:px-4">
        <Story />
      </div>
    ),
  ],
  args: { modes, start: "default", text: "", onPick: fn() },
} satisfies Meta<typeof BoxWithMode>;

export default meta;
type Story = StoryObj<typeof meta>;

const words = "Read my notes from this week and turn them into a short summary";
const field = (canvasElement: HTMLElement) =>
  within(canvasElement).getByRole("textbox", { name: "Message Claude Agent" });
const button = (canvasElement: HTMLElement, name: string) =>
  within(canvasElement).findByRole("button", { name: `Mode, ${name}` });

/** The expanded box shows the mode icon and name after the model button. */
export const Standard: Story = {
  args: { text: words },
  play: async ({ canvasElement }) => {
    const model = within(canvasElement).getByRole("button", { name: "Opus 5.6" });
    const standard = await button(canvasElement, "Standard");
    await expect(standard).toHaveTextContent("Standard");
    await expect(standard.getBoundingClientRect().left).toBeGreaterThan(
      model.getBoundingClientRect().right,
    );
  },
};

/** The mode button disappears when the box collapses to one row. */
export const NotTyping: Story = {
  play: async ({ canvasElement }) => {
    await expect(field(canvasElement)).toBeVisible();
    await expect(within(canvasElement).queryByRole("button", { name: /^Mode/ })).toBeNull();
  },
};

/** The menu follows the agent's order. A check marks the current mode. */
export const Menu: Story = {
  play: async ({ canvasElement, args }) => {
    await userEvent.click(field(canvasElement));
    await userEvent.click(await button(canvasElement, "Standard"));
    const menu = within(await screen.findByRole("menu"));
    await waitFor(() => expect(menu.getByText("Shift+Tab")).toBeVisible());
    const rows = menu.getAllByRole("menuitemradio");
    await expect(rows.map((row) => row.textContent)).toEqual(
      modes.map(({ name, description }) => `${name}${description}`),
    );
    await expect(rows.map((row) => row.ariaChecked)).toEqual([
      "true",
      "false",
      "false",
      "false",
      "false",
    ]);
    await userEvent.click(menu.getByRole("menuitemradio", { name: /^Plan/ }));
    await expect(args.onPick).toHaveBeenLastCalledWith("plan", false);
    await expect(await button(canvasElement, "Plan")).toBeVisible();
    await waitFor(() => expect(field(canvasElement)).toHaveFocus());
  },
};

/** For other modes, Chats shows the agent's description if available or just the mode name. */
export const OtherModes: Story = {
  args: {
    modes: [mode("ask", "Ask", "The agent's own description"), mode("code", "Code", null)],
    start: "code",
  },
  play: async ({ canvasElement }) => {
    await userEvent.click(field(canvasElement));
    await userEvent.click(await button(canvasElement, "Code"));
    const rows = within(await screen.findByRole("menu")).getAllByRole("menuitemradio");
    await expect(rows.map((row) => row.textContent)).toEqual([
      "AskThe agent's own description",
      "Code",
    ]);
  },
};

/** The button stays hidden until the agent lists its modes. */
export const NoModesYet: Story = {
  args: { modes: [], start: null, text: words },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole("button", { name: /^Mode/ })).toBeNull();
  },
};

const pickBypass = async (canvasElement: HTMLElement, from: string) => {
  // If the menu reopens too soon, clicking "Bypass permissions" can do nothing.
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  await userEvent.click(await button(canvasElement, from));
  await userEvent.click(await screen.findByRole("menuitemradio", { name: /^Bypass permissions/ }));
};

/** Cancel keeps the current mode. After you choose Allow access, Chats skips the dialog for this chat. */
export const Confirmation: Story = {
  play: async ({ canvasElement, args }) => {
    await userEvent.click(field(canvasElement));
    await pickBypass(canvasElement, "Standard");
    const dialog = within(await screen.findByRole("dialog", { name: "Bypass permissions" }));
    const warning = dialog.getByText(
      "The agent can run commands and change any file on your computer without asking.",
    );
    await waitFor(() => expect(warning).toBeVisible());
    const cancel = dialog.getByRole("button", { name: "Cancel" });
    await waitFor(() => expect(cancel).toHaveFocus());
    const allow = dialog.getByRole("button", { name: "Allow access" });
    await expect(cancel.getBoundingClientRect().right).toBeLessThan(
      allow.getBoundingClientRect().left,
    );
    await userEvent.click(cancel);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(field(canvasElement)).toHaveFocus());
    await expect(args.onPick).not.toHaveBeenCalled();

    await pickBypass(canvasElement, "Standard");
    await userEvent.click(await screen.findByRole("button", { name: "Allow access" }));
    await expect(args.onPick).toHaveBeenLastCalledWith("bypassPermissions", true);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await expect(within(canvasElement).getByText("Claude is bypassing permissions")).toBeVisible();

    await userEvent.click(await button(canvasElement, "Bypass permissions"));
    await userEvent.click(await screen.findByRole("menuitemradio", { name: /^Standard/ }));
    await pickBypass(canvasElement, "Standard");
    await button(canvasElement, "Bypass permissions");
    await expect(screen.queryByRole("dialog")).toBeNull();
    await expect(args.onPick).toHaveBeenLastCalledWith("bypassPermissions", false);
  },
};

/** The Bypass permissions dialog opens with focus on Cancel. */
export const Asking: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(field(canvasElement));
    await pickBypass(canvasElement, "Standard");
    const allow = await screen.findByRole("button", { name: "Allow access" });
    await waitFor(() => expect(allow).toBeVisible());
  },
};

/** A solid button (dark orange in Light, amber in Dark) and a warning below the box show that the agent is bypassing permissions. */
export const Bypassing: Story = {
  args: { start: "bypassPermissions", text: words },
  play: async ({ canvasElement }) => {
    const solid = getComputedStyle(await button(canvasElement, "Bypass permissions"));
    const tokens = getComputedStyle(document.documentElement);
    await expect(solid.backgroundColor).toBe(tokens.getPropertyValue("--warning"));
    await expect(solid.color).toBe(tokens.getPropertyValue("--warning-foreground"));
    await expect(field(canvasElement)).toHaveAccessibleDescription(
      "Claude is bypassing permissions",
    );
  },
};

/** The warning stays visible when the box collapses and the button disappears. */
export const BypassingNotTyping: Story = {
  args: { start: "bypassPermissions" },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole("button", { name: /^Mode/ })).toBeNull();
    await expect(within(canvasElement).getByText("Claude is bypassing permissions")).toBeVisible();
  },
};

/** On phones, only the icon is visible. Screen readers still announce the mode name. */
export const OnPhone: Story = {
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement, args }) => {
    await userEvent.click(field(canvasElement));
    const icon = await button(canvasElement, "Standard");
    await expect(within(icon).getByText("Standard")).not.toBeVisible();
    const { width, height } = icon.getBoundingClientRect();
    await expect(width).toBe(height);
    await userEvent.click(icon);
    const sheet = await screen.findByRole("dialog", { name: "Mode" });
    await expect(sheet).toHaveAttribute("data-slot", "sheet-content");
    await expect(within(sheet).queryByText("Shift+Tab")).toBeNull();
    await userEvent.click(within(sheet).getByRole("button", { name: /^Bypass permissions/ }));
    await userEvent.click(await screen.findByRole("button", { name: "Allow access" }));
    await expect(args.onPick).toHaveBeenLastCalledWith("bypassPermissions", true);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const amber = await button(canvasElement, "Bypass permissions");
    await waitFor(() => expect(amber).toHaveFocus());
  },
};
