import type { SpeechAnswer, SpeechInstallEvent, SpeechModel } from "@nido/chats/contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { expect, fireEvent, screen, userEvent, waitFor, within } from "storybook/test";
import { followSpeechInstall, resetSpeechInstallProgress } from "@/api/speech-installs";
import { DictationSettings } from "./DictationSettings";

const model: SpeechModel = {
  id: "parakeet",
  name: "Parakeet TDT 0.6B v3",
  maker: "NVIDIA",
  license: "CC BY 4.0",
  credit: "Parakeet TDT 0.6B v3 by NVIDIA, CC BY 4.0",
  downloadBytes: 716_514_953,
  installedBytes: null,
  languages: ["English"],
  state: "not-installed",
};
const notInstalled: SpeechAnswer = { supported: true, inUse: null, models: [model] };
const installed: SpeechAnswer = {
  supported: true,
  inUse: model.id,
  models: [{ ...model, state: "installed", downloadBytes: 0, installedBytes: 720_000_000 }],
};
const speech = (answer: SpeechAnswer) =>
  http.get("/v1/chats/speech", () => HttpResponse.json(answer));
const path = "/v1/chats/speech/models/parakeet";
const removeDialog = async () =>
  within(await screen.findByRole("dialog", { name: "Remove dictation?" }));

const meta = {
  title: "Settings/DictationSettings",
  tags: ["autodocs"],
  component: DictationSettings,
  beforeEach: resetSpeechInstallProgress,
  parameters: {
    docs: {
      description: {
        component:
          "In Settings → Chats, install or remove dictation for the whole Home and see the speech model credit.",
      },
    },
  },
} satisfies Meta<typeof DictationSettings>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The row shows the installed size and model credit. After removal, it shows the estimated download size. */
export const Installed: Story = {
  parameters: {
    demoHandlers: [speech(installed), http.delete(path, () => HttpResponse.json(notInstalled))],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("720 MB")).toBeVisible();
    await expect(canvas.getByText(/^Speech model: Parakeet TDT 0\.6B v3 by NVIDIA/)).toBeVisible();
    const remove = canvas.getByRole("button", { name: "Remove" });
    await userEvent.click(remove);
    const asking = await removeDialog();
    // The dialog may still be fading in.
    await waitFor(() =>
      expect(asking.getByText("This will delete the speech model.")).toBeVisible(),
    );
    await userEvent.click(asking.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await expect(canvas.getByText("720 MB")).toBeVisible();
    await waitFor(() => expect(remove).toHaveFocus());
    await userEvent.click(remove);
    await userEvent.click((await removeDialog()).getByRole("button", { name: "Remove" }));
    await expect(await canvas.findByText("Not installed")).toBeVisible();
    await expect(canvas.getByText("About 700 MB")).toBeVisible();
    await waitFor(() => expect(canvas.getByRole("button", { name: "Install" })).toHaveFocus());
  },
};

/** Select Install to see elapsed time, download progress, and Cancel. */
export const NotInstalled: Story = {
  parameters: {
    demoHandlers: [
      speech(notInstalled),
      http.post(`${path}/install`, () =>
        HttpResponse.json({ ...notInstalled, models: [{ ...model, state: "installing" }] }),
      ),
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const install = await canvas.findByRole("button", { name: "Install" });
    // A simulated keydown never clicks Install, so check that the handler prevents the repeat.
    await expect(fireEvent.keyDown(install, { key: "Enter", repeat: true })).toBe(false);
    await userEvent.click(install);
    await expect(canvas.getByText(/^Installing · \d+s$/)).toBeVisible();
    await expect(canvas.getByRole("status")).toHaveTextContent("Downloading 0 of 717 MB…");
    await expect(canvas.getByRole("button", { name: "Cancel" })).toBeVisible();
  },
};

const event = { modelId: model.id, startedAt: "2026-12-28T08:00:00.000Z", elapsedMs: 48_000 };
const after = (change: SpeechInstallEvent) => () => {
  resetSpeechInstallProgress();
  followSpeechInstall(change);
};

/** Screen readers announce “Downloading” once as the numbers change. */
export const Installing: Story = {
  beforeEach: after({
    ...event,
    type: "install-step",
    step: { kind: "downloading", bytes: 212_000_000, totalBytes: 716_514_953 },
  }),
  parameters: { demoHandlers: [speech(notInstalled)] },
  play: async ({ canvasElement }) => {
    const status = await within(canvasElement).findByRole("status");
    await expect(status).toHaveTextContent("Downloading 212 of 717 MB…");
    await expect(within(status).getByText("212 of 717 MB…")).toHaveAttribute("aria-live", "off");
  },
};

/** If verification fails, the row explains why and offers Try again. */
export const InstallFailed: Story = {
  beforeEach: after({
    ...event,
    type: "install-ended",
    end: { kind: "failed", reason: "integrity" },
  }),
  parameters: { demoHandlers: [speech(notInstalled)] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("button", { name: "Try again" })).toBeVisible();
    await expect(canvas.getByRole("status")).toHaveTextContent("Download failed verification.");
  },
};

/** After you cancel, the row shows “Installation canceled.” and offers Install again. */
export const InstallCanceled: Story = {
  beforeEach: after({ ...event, type: "install-ended", end: { kind: "canceled" } }),
  parameters: { demoHandlers: [speech(notInstalled)] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("button", { name: "Install" })).toBeVisible();
    await expect(canvas.getByRole("status")).toHaveTextContent("Installation canceled.");
  },
};

/** If removal fails, the row explains why and leaves Remove available. */
export const RemoveFails: Story = {
  parameters: {
    demoHandlers: [
      speech(installed),
      http.delete(path, () =>
        HttpResponse.json(
          { error: { code: "chats-not-running", message: "Chats isn't running." } },
          { status: 503 },
        ),
      ),
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "Remove" }));
    await userEvent.click((await removeDialog()).getByRole("button", { name: "Remove" }));
    await expect(await canvas.findByRole("alert")).toHaveTextContent("Chats isn't running.");
    await expect(canvas.getByRole("button", { name: "Remove" })).toBeEnabled();
  },
};

/**
 * Remove asks before deleting the speech model. Cancel, X, and Escape
 * leave it installed and return focus to Remove.
 */
export const RemoveAsks: Story = {
  parameters: { demoHandlers: [speech(installed)] },
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole("button", { name: "Remove" }));
    const asking = await removeDialog();
    const remove = asking.getByRole("button", { name: "Remove" });
    await waitFor(() => expect(remove).toBeVisible());
    // A simulated keydown never clicks Remove, so check that the dialog prevents the repeat.
    await expect(fireEvent.keyDown(remove, { key: "Enter", repeat: true })).toBe(false);
  },
};

/** On unsupported computers, Settings shows a message without an Install button. */
export const NotSupported: Story = {
  parameters: { demoHandlers: [speech({ supported: false, inUse: null, models: [model] })] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("Dictation isn't supported.")).toBeVisible();
    await expect(canvas.queryByRole("button")).toBeNull();
  },
};
