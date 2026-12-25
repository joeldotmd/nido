import type { InstallProgress } from "@nido/chats/client";
import { AgentInstallCard, AgentsCard, type InstallableAgent } from "@nido/chats/screens";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import { agentLogos } from "@/assets/agent-logos/agent-logos";

const notInstalled = {
  state: "not-installed" as const,
  version: null,
  listedVersion: "0.119.2",
  installedAt: null,
  askedBy: null,
};

const agent: InstallableAgent = {
  id: "claude-code",
  name: "Claude Agent",
  programName: "Claude Code",
  version: null,
  status: "not-installed",
  adapter: notInstalled,
  logo: agentLogos["claude-code"] ?? null,
};

const withProgram: InstallableAgent = { ...agent, version: "2.1.0", status: "ready" };

const version = "0.119.2";
const bytes = 42_300_000;
// Started 6 seconds before the story opens, so its timer reads 6s.
const running = (step: Extract<InstallProgress, { kind: "running" }>["step"]) => ({
  kind: "running" as const,
  step,
  startedAt: Date.now() - 6_000,
});

/** The card for adding agents, with the agent chosen and its install at `progress`. */
function Card({
  agent,
  chosen,
  progress,
  onInstall,
  onCancel,
}: {
  agent: InstallableAgent;
  chosen: boolean;
  progress: InstallProgress;
  onInstall(agentId: string): void;
  onCancel(agentId: string): void;
}) {
  const [selected, setSelected] = useState(chosen ? agent.id : null);
  return (
    <AgentsCard
      agents={[agent]}
      selected={selected}
      progress={() => progress}
      onSelect={setSelected}
      onInstall={onInstall}
      onCancel={onCancel}
    />
  );
}

const meta = {
  title: "Chats/AgentInstall",
  tags: ["autodocs"],
  component: Card,
  parameters: {
    docs: {
      description: {
        component:
          'The card a new chat shows while no agent is installed (`AgentsCard`): "Available agents", "Install an agent to get started.", and every supported agent as a logo in one row. The chosen one\'s install row (`InstallRow`) opens under the logos: its name, "Not installed" under it while it isn\'t, the one button at the end of the row, and a line below. Install starts it; while it runs the row reads "Installing · 6s", counting each second, with Cancel, and each step as a line: done ones with a check, the current one with a spinner. Then "Claude Agent is ready.", or the reason it failed in the error color with Try again, or "Installation canceled." with Install. The same row shows in the agent menu and above a chat\'s box.',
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
    agent,
    chosen: true,
    progress: { kind: "none" },
    onInstall: fn(),
    onCancel: fn(),
  },
} satisfies Meta<typeof Card>;

export default meta;
type Story = StoryObj<typeof meta>;

// The logo's description, which isn't the status under the agent's name.
const notStatus = "script, style, [hidden]";

const card = (canvasElement: HTMLElement) =>
  within(within(canvasElement).getByRole("region", { name: "Available agents" }));

/** No agent chosen yet: the logos alone. Choosing one opens its row. */
export const Agents: Story = {
  args: { chosen: false },
  play: async ({ canvasElement }) => {
    const inCard = card(canvasElement);
    await expect(inCard.getByText("Install an agent to get started.")).toBeVisible();
    await expect(inCard.queryByRole("button", { name: "Install" })).toBeNull();
    await userEvent.click(inCard.getByRole("button", { name: "Claude Agent" }));
    await expect(inCard.getByRole("button", { name: "Claude Agent" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(inCard.getByRole("button", { name: "Install" })).toBeVisible();
  },
};

/** The same on a phone. */
export const AgentsOnPhone: Story = {
  args: { chosen: false },
  globals: { viewport: { value: "phone" } },
};

/** Claude Code's own program isn't on this computer: the row says it installs it. */
export const NotInstalled: Story = {
  play: async ({ canvasElement, args }) => {
    const inCard = card(canvasElement);
    await expect(inCard.getByText("Not installed", { ignore: notStatus })).toBeVisible();
    await expect(
      inCard.getByText("Install Claude Code on this computer to use in Chats."),
    ).toBeVisible();
    await userEvent.click(inCard.getByRole("button", { name: "Install" }));
    await expect(args.onInstall).toHaveBeenCalledWith("claude-code");
  },
};

/** The same on a phone. */
export const NotInstalledOnPhone: Story = {
  globals: { viewport: { value: "phone" } },
};

/** Claude Code's program is already here: no status, and the row says it uses it. */
export const ExistingProgram: Story = {
  args: { agent: withProgram },
  play: async ({ canvasElement }) => {
    const inCard = card(canvasElement);
    await expect(inCard.queryByText("Not installed", { ignore: notStatus })).toBeNull();
    await expect(inCard.getByText("Use your existing Claude Code installation.")).toBeVisible();
  },
};

/** Finding the version: the timer, Cancel, and the first step in progress. */
export const FindingVersion: Story = {
  args: { progress: running({ kind: "finding-version" }) },
  play: async ({ canvasElement, args }) => {
    const inCard = card(canvasElement);
    await expect(inCard.getByText(/^Installing · \d+s$/)).toBeVisible();
    await expect(inCard.getByText("Finding the latest version…")).toBeVisible();
    await userEvent.click(inCard.getByRole("button", { name: "Cancel" }));
    await expect(args.onCancel).toHaveBeenCalledWith("claude-code");
  },
};

/** Downloading: the version found, and the download's size so far. */
export const Downloading: Story = {
  args: { progress: running({ kind: "downloading", version, bytes }) },
  play: async ({ canvasElement }) => {
    const inCard = card(canvasElement);
    await expect(inCard.getByText("Version 0.119.2")).toBeVisible();
    await expect(inCard.getByText("Downloading 42 MB…")).toBeVisible();
  },
};

/** The same on a phone. */
export const DownloadingOnPhone: Story = {
  args: { progress: running({ kind: "downloading", version, bytes }) },
  globals: { viewport: { value: "phone" } },
};

/** Starting: the download done, and the agent starting. */
export const Starting: Story = {
  args: { progress: running({ kind: "starting", version, bytes }) },
  play: async ({ canvasElement }) => {
    const inCard = card(canvasElement);
    await expect(inCard.getByText("Downloaded 42 MB")).toBeVisible();
    await expect(inCard.getByText("Claude Agent is starting…")).toBeVisible();
  },
};

/** The same on a phone. */
export const StartingOnPhone: Story = {
  args: { progress: running({ kind: "starting", version, bytes }) },
  globals: { viewport: { value: "phone" } },
};

/** Installed: one line with a check, and no button. */
export const Ready: Story = {
  args: { progress: { kind: "ended", end: { kind: "installed", version }, version } },
  play: async ({ canvasElement }) => {
    const inCard = card(canvasElement);
    await expect(inCard.getByText("Claude Agent is ready.")).toBeVisible();
    await expect(inCard.queryByRole("button", { name: /Install|Cancel|Try again/ })).toBeNull();
  },
};

/** The same on a phone. */
export const ReadyOnPhone: Story = {
  args: { progress: { kind: "ended", end: { kind: "installed", version }, version } },
  globals: { viewport: { value: "phone" } },
};

/** Failed: the reason in the error color, and Try again. */
export const Failed: Story = {
  args: { progress: { kind: "ended", end: { kind: "failed", reason: "unreachable" }, version } },
  play: async ({ canvasElement, args }) => {
    const inCard = card(canvasElement);
    await expect(inCard.getByRole("status")).toHaveTextContent(
      "Unable to install: the download server isn't responding",
    );
    await userEvent.click(inCard.getByRole("button", { name: "Try again" }));
    await expect(args.onInstall).toHaveBeenCalledWith("claude-code");
  },
};

/** The same on a phone. */
export const FailedOnPhone: Story = {
  args: { progress: { kind: "ended", end: { kind: "failed", reason: "unreachable" }, version } },
  globals: { viewport: { value: "phone" } },
};

/** Refused before it started: the server's sentence, its command in the code font. */
export const ProgramMissing: Story = {
  args: {
    progress: {
      kind: "refused",
      message: "Unable to install: `claude` isn't installed on this computer",
    },
  },
  play: async ({ canvasElement }) => {
    const inCard = card(canvasElement);
    await expect(inCard.getByText("claude", { selector: "code" })).toBeVisible();
  },
};

/** Canceled: the row says so, with Install again. */
export const Canceled: Story = {
  args: { progress: { kind: "ended", end: { kind: "canceled" }, version } },
  play: async ({ canvasElement }) => {
    const inCard = card(canvasElement);
    await expect(inCard.getByText("Installation canceled.")).toBeVisible();
    await expect(inCard.getByRole("button", { name: "Install" })).toBeVisible();
  },
};

/** The row above a chat's box, with the agent's logo, while its adapter is missing. */
export const AboveMessageBox: Story = {
  render: (args) => (
    <AgentInstallCard
      agent={args.agent}
      progress={args.progress}
      onInstall={() => args.onInstall(args.agent.id)}
      onCancel={() => args.onCancel(args.agent.id)}
    />
  ),
  play: async ({ canvasElement }) => {
    const row = within(within(canvasElement).getByRole("region", { name: "Claude Agent" }));
    await expect(row.getByRole("button", { name: "Install" })).toBeVisible();
  },
};

/** The same on a phone. */
export const AboveMessageBoxOnPhone: Story = {
  ...AboveMessageBox,
  play: undefined,
  globals: { viewport: { value: "phone" } },
};
