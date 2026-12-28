import type { SpeechAnswer, SpeechModel } from "@nido/chats/contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { expect, userEvent, within } from "storybook/test";
import { resetSpeechInstallProgress } from "@/api/speech-installs";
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
    await userEvent.click(canvas.getByRole("button", { name: "Remove" }));
    await expect(await canvas.findByText("Not installed")).toBeVisible();
    await expect(canvas.getByText("About 700 MB")).toBeVisible();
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
    await userEvent.click(await canvas.findByRole("button", { name: "Install" }));
    await expect(canvas.getByText(/^Installing · \d+s$/)).toBeVisible();
    await expect(canvas.getByText("Downloading 0 of 717 MB…")).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Cancel" })).toBeVisible();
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
    await expect(await canvas.findByRole("alert")).toHaveTextContent("Chats isn't running.");
    await expect(canvas.getByRole("button", { name: "Remove" })).toBeEnabled();
  },
};

/** Without a runtime package for this computer, Settings explains that dictation is unavailable and shows no button. */
export const NotSupported: Story = {
  parameters: { demoHandlers: [speech({ supported: false, inUse: null, models: [model] })] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("Dictation isn't supported.")).toBeVisible();
    await expect(canvas.queryByRole("button")).toBeNull();
  },
};
