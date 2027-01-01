import type { SpeechAnswer, SpeechInstallEvent, SpeechModel } from "@nido/chats/contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { expect, fireEvent, screen, userEvent, waitFor, within } from "storybook/test";
import { followSpeechInstall, resetSpeechInstallProgress } from "@/api/speech-installs";
import { DictationSettings } from "./DictationSettings";

const model = {
  credit: null,
  installedBytes: null,
  wordErrorRate: null,
  speed: null,
  state: "not-installed",
} satisfies Partial<SpeechModel>;
const parakeet: SpeechModel = {
  ...model,
  id: "parakeet",
  name: "Parakeet TDT 0.6B v3",
  shortName: "Parakeet",
  maker: "NVIDIA",
  license: "CC BY 4.0",
  credit: "Parakeet TDT 0.6B v3 by NVIDIA, CC BY 4.0",
  downloadBytes: 716_514_953,
  memoryBytes: 830_000_000,
  wordErrorRate: 6.34,
  languages:
    "Bulgarian, Croatian, Czech, Danish, Dutch, English, Estonian, Finnish, French, German, Greek, Hungarian, Italian, Latvian, Lithuanian, Maltese, Polish, Portuguese, Romanian, Russian, Slovak, Slovenian, Spanish, Swedish, Ukrainian".split(
      ", ",
    ),
};
const whisperLanguages = [
  "English",
  ...Array.from({ length: 98 }, (_, at) => `Language ${at + 2}`),
];
const small: SpeechModel = {
  ...model,
  id: "small",
  name: "Whisper small",
  shortName: "Whisper small",
  maker: "OpenAI",
  license: "Apache 2.0",
  downloadBytes: 375_485_327,
  memoryBytes: 850_000_000,
  languages: whisperLanguages,
};
const turbo: SpeechModel = {
  ...model,
  id: "turbo",
  name: "Whisper turbo",
  shortName: "Whisper turbo",
  maker: "OpenAI",
  license: "MIT",
  downloadBytes: 1_036_613_791,
  memoryBytes: 1_500_000_000,
  wordErrorRate: 7.83,
  languages: whisperLanguages,
};
const installed = (of: SpeechModel, bytes: number, speed: SpeechModel["speed"]): SpeechModel => ({
  ...of,
  state: "installed",
  downloadBytes: 0,
  installedBytes: bytes,
  speed,
});
const fastParakeet = installed(parakeet, 720_000_000, { kind: "live", sentenceMs: 600 });
const slowerSmall = installed(small, 420_000_000, { kind: "pauses", sentenceMs: 2_500 });

const two: SpeechAnswer = {
  supported: true,
  inUse: parakeet.id,
  models: [fastParakeet, slowerSmall, turbo],
};
const one: SpeechAnswer = { ...two, models: [fastParakeet, small, turbo] };
const none: SpeechAnswer = { supported: true, inUse: null, models: [parakeet, small, turbo] };
const speech = (answer: SpeechAnswer) =>
  http.get("/v1/chats/speech", () => HttpResponse.json(answer));
const models = "/v1/chats/speech/models";

const row = (canvasElement: HTMLElement, name: string) => {
  const about = within(canvasElement).getByRole("button", { name: `About ${name}` });
  return within(about.closest("li") ?? canvasElement);
};
const openDetails = async (canvasElement: HTMLElement, name: string) => {
  await userEvent.click(
    await within(canvasElement).findByRole("button", { name: `About ${name}` }),
  );
  return within(await screen.findByRole("dialog", { name: `About ${name}` }));
};

const meta = {
  title: "Settings/DictationSettings",
  tags: ["autodocs"],
  component: DictationSettings,
  beforeEach: resetSpeechInstallProgress,
  parameters: {
    docs: {
      description: {
        component: "Settings shows the speech models for this Home.",
      },
    },
  },
} satisfies Meta<typeof DictationSettings>;

export default meta;
type Story = StoryObj<typeof meta>;

/** With two models installed, Use switches dictation from Parakeet to Whisper small. */
export const List: Story = {
  parameters: {
    demoHandlers: [
      speech(two),
      http.post(`${models}/small/use`, () => HttpResponse.json({ ...two, inUse: small.id })),
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const use = await canvas.findByRole("button", { name: "Use Whisper small" });
    await expect(document.body).toHaveFocus();
    await expect(row(canvasElement, "Parakeet").getByText("In use")).toBeVisible();
    await expect(
      row(canvasElement, "Parakeet").getByRole("img", {
        name: "Speed: Fast",
      }),
    ).toBeVisible();
    // Whisper turbo hasn't run here yet, so it has no speed icon.
    const facts = row(canvasElement, "Whisper turbo").getAllByRole("img");
    await expect(facts.map((fact) => fact.getAttribute("aria-label"))).toEqual([
      "Accuracy: 92.2%",
      "99 languages",
    ]);
    await expect(facts[0]).toHaveTextContent("92.2%");
    await userEvent.click(use);
    await waitFor(() =>
      expect(row(canvasElement, "Whisper small").getByText("In use")).toBeVisible(),
    );
    await expect(canvas.getByRole("button", { name: "Use Parakeet" })).toBeVisible();
    // The info button takes focus when Use disappears.
    await waitFor(() =>
      expect(canvas.getByRole("button", { name: "About Whisper small" })).toHaveFocus(),
    );
  },
};

const cardShows = (text: string) =>
  waitFor(() => expect(screen.getByRole("tooltip")).toHaveTextContent(text));

/** Hover over a model or focus its About button to open the same card as in the microphone menu. */
export const Card: Story = {
  parameters: { demoHandlers: [speech(two)] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const about = await canvas.findByRole("button", { name: "About Parakeet" });
    await userEvent.tab();
    await expect(about).toHaveFocus();
    await cardShows("English, Spanish, French +22 more");
    await userEvent.keyboard("{ArrowRight}");
    await cardShows("Swedish, Ukrainian");
    // Only one card shows, even while focus stays on another model.
    await userEvent.hover(canvas.getByText("Whisper small"));
    await cardShows("Whisper smallSpeedMediumDisplays words at each pauseAccuracyNot available");
    // The card stays off the list, so the mouse can move on to any other model.
    await waitFor(() => {
      const card = screen.getByRole("tooltip").getBoundingClientRect();
      const list = canvas.getByRole("list", { name: "Speech models" }).getBoundingClientRect();
      expect(card.bottom <= list.top || card.top >= list.bottom).toBe(true);
    });

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
    await userEvent.unhover(canvas.getByText("Whisper small"));

    await userEvent.hover(canvas.getByText("Parakeet"));
    await cardShows("ParakeetSpeedFastDisplays words as you speakAccuracy93.7%");
    await userEvent.unhover(canvas.getByText("Parakeet"));
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());

    // The details replace the card.
    await userEvent.hover(canvas.getByText("Whisper small"));
    await cardShows("Whisper small");
    await userEvent.click(canvas.getByRole("button", { name: "About Whisper small" }));
    await screen.findByRole("dialog", { name: "About Whisper small" });
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  },
};

/** On a phone, tap a model to open its card. Tapping or holding a button still presses it. */
export const CardOnPhone: Story = {
  globals: { viewport: { value: "phone" } },
  parameters: {
    demoHandlers: [
      speech(two),
      http.post(`${models}/small/use`, () => HttpResponse.json({ ...two, inUse: small.id })),
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const touch = { pointerType: "touch" };
    const press = async (target: HTMLElement, ms = 0) => {
      fireEvent.pointerDown(target, touch);
      await new Promise((resolve) => setTimeout(resolve, ms));
      fireEvent.pointerUp(target, touch);
      // The browser clicks unless touchend was prevented.
      if (await fireEvent.touchEnd(target)) fireEvent.click(target, { detail: 1 });
    };
    const name = await canvas.findByText("Parakeet");
    await press(name);
    await cardShows("Displays words as you speak");
    await press(name);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());

    // After Escape closes the card, one tap opens it again.
    await press(name);
    await cardShows("Displays words as you speak");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
    await press(name);
    await cardShows("Displays words as you speak");
    await press(name);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());

    await press(canvas.getByRole("button", { name: "About Parakeet" }), 700);
    await screen.findByRole("dialog", { name: "About Parakeet" });
    await expect(screen.queryByRole("tooltip")).toBeNull();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await press(canvas.getByRole("button", { name: "Use Whisper small" }), 700);
    await expect(await canvas.findByRole("button", { name: "Use Parakeet" })).toBeVisible();
  },
};

/** No models are installed. Get starts the download. */
export const NoneInstalled: Story = {
  parameters: {
    demoHandlers: [
      speech(none),
      http.post(`${models}/small/install`, () =>
        HttpResponse.json({
          ...none,
          models: [parakeet, { ...small, state: "installing" }, turbo],
        }),
      ),
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const get = await canvas.findByRole("button", { name: "Get Whisper small" });
    // A simulated keydown never clicks Get, so check that the button prevents the repeat.
    await expect(fireEvent.keyDown(get, { key: "Enter", repeat: true })).toBe(false);
    await userEvent.click(get);
    const small = row(canvasElement, "Whisper small");
    await expect(small.getByText(/^Installing · \d+s$/)).toBeVisible();
    await expect(small.getByRole("status")).toHaveTextContent("Downloading 0 of 375 MB…");
    await expect(canvas.getByRole("button", { name: "Cancel Whisper small" })).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Get Parakeet" })).toBeVisible();
  },
};

const event = { modelId: small.id, startedAt: "2026-12-28T08:00:00.000Z", elapsedMs: 48_000 };
const after = (change: SpeechInstallEvent) => () => {
  resetSpeechInstallProgress();
  followSpeechInstall(change);
};

/** Screen readers announce “Downloading” once as the numbers change. */
export const Downloading: Story = {
  beforeEach: after({
    ...event,
    type: "install-step",
    step: { kind: "downloading", bytes: 212_000_000, totalBytes: 375_485_327 },
  }),
  parameters: { demoHandlers: [speech(one)] },
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole("button", { name: "Cancel Whisper small" });
    const status = row(canvasElement, "Whisper small").getByRole("status");
    await expect(status).toHaveTextContent("Downloading 212 of 375 MB…");
    await expect(within(status).getByText("212 of 375 MB…")).toHaveAttribute("aria-live", "off");
  },
};

/** If verification fails, the row explains why and offers Try again. */
export const Failed: Story = {
  beforeEach: after({
    ...event,
    type: "install-ended",
    end: { kind: "failed", reason: "integrity" },
  }),
  parameters: { demoHandlers: [speech(one)] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("button", { name: "Try again Whisper small" }),
    ).toBeVisible();
    await expect(canvas.getByRole("alert")).toHaveTextContent("Download failed verification.");
  },
};

/** Parakeet’s details show its name, speed, accuracy, error rate, languages, and license. */
export const Details: Story = {
  parameters: { demoHandlers: [speech(two)] },
  play: async ({ canvasElement }) => {
    const details = await openDetails(canvasElement, "Parakeet");
    await waitFor(() => expect(details.getByText("Parakeet TDT 0.6B v3")).toBeVisible());
    await expect(
      details.getByText("0.6s per sentence. Displays words as you speak."),
    ).toBeVisible();
    const value = (name: string) => details.getByText(name).nextElementSibling;
    await expect(value("Accuracy")).toHaveTextContent("93.7% correct words in English tests");
    await expect(value("Error rate")).toHaveTextContent("6.3%");
    await expect(details.getByText(/^Bulgarian, .*Ukrainian$/)).toBeVisible();
    await expect(details.getByText("CC BY 4.0")).toBeVisible();
    await expect(details.getAllByRole("term").map((term) => term.textContent)).toEqual([
      "Speed",
      "Accuracy",
      "Error rate",
      "Size",
      "Memory",
      "25 languages",
      "Maker",
      "License",
    ]);
  },
};

/** Remove asks for confirmation. Both Cancel and Remove return focus to the info button. */
export const RemoveAsks: Story = {
  parameters: {
    demoHandlers: [speech(two), http.delete(`${models}/small`, () => HttpResponse.json(one))],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const ask = async () => {
      const details = await openDetails(canvasElement, "Whisper small");
      await userEvent.click(details.getByRole("button", { name: "Remove" }));
      return within(await screen.findByRole("dialog", { name: "Remove Whisper small?" }));
    };
    let asking = await ask();
    // The dialog fades in, so its text may not be visible yet.
    await waitFor(() =>
      expect(asking.getByText("This will delete the speech model.")).toBeVisible(),
    );
    // A simulated keydown never clicks Remove, so check that the dialog prevents the repeat.
    const remove = asking.getByRole("button", { name: "Remove" });
    await expect(fireEvent.keyDown(remove, { key: "Enter", repeat: true })).toBe(false);
    await userEvent.click(asking.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const about = canvas.getByRole("button", { name: "About Whisper small" });
    await waitFor(() => expect(about).toHaveFocus());
    await expect(canvas.getByRole("button", { name: "Use Whisper small" })).toBeVisible();
    asking = await ask();
    await userEvent.click(asking.getByRole("button", { name: "Remove" }));
    await expect(await canvas.findByRole("button", { name: "Get Whisper small" })).toBeVisible();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(about).toHaveFocus());
  },
};

/** The last model prompts “Remove dictation?” If Chats refuses, the model stays in use. */
export const RemoveLast: Story = {
  parameters: {
    demoHandlers: [
      speech(one),
      http.delete(`${models}/parakeet`, () =>
        HttpResponse.json(
          { error: { code: "chats-not-running", message: "Chats isn't running." } },
          { status: 503 },
        ),
      ),
    ],
  },
  play: async ({ canvasElement }) => {
    const details = await openDetails(canvasElement, "Parakeet");
    await userEvent.click(details.getByRole("button", { name: "Remove" }));
    const asking = within(await screen.findByRole("dialog", { name: "Remove dictation?" }));
    await userEvent.click(asking.getByRole("button", { name: "Remove" }));
    await expect(await within(canvasElement).findByRole("alert")).toHaveTextContent(
      "Chats isn't running.",
    );
    await expect(row(canvasElement, "Parakeet").getByText("In use")).toBeVisible();
  },
};

/** On a phone, model details open in a sheet. */
export const OnPhone: Story = {
  globals: { viewport: { value: "phone" } },
  parameters: { demoHandlers: [speech(two)] },
  play: async ({ canvasElement }) => {
    const details = await openDetails(canvasElement, "Parakeet");
    await waitFor(() => expect(details.getByText("Parakeet TDT 0.6B v3")).toBeVisible());
    await expect(await screen.findByRole("dialog")).toHaveAttribute("data-slot", "sheet-content");
  },
};

/** On unsupported computers, Settings shows a message without an Install button. */
export const NotSupported: Story = {
  parameters: { demoHandlers: [speech({ supported: false, inUse: null, models: [] })] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("Dictation isn't supported.")).toBeVisible();
    await expect(canvas.queryByRole("button")).toBeNull();
  },
};
