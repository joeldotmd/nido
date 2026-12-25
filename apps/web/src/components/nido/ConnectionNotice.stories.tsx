import type { Meta, StoryObj } from "@storybook/react-vite";
import type { SettingsSnapshot } from "@nido/core/settings-contract";
import { useEffect } from "react";
import { expect, waitFor, within } from "storybook/test";
import { Toaster, toast } from "@nido/ui";
import { apiConnection } from "@/api/api-connection";
import { SettingsContext } from "@/settings/settings-context";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";
import { ConnectionNotice } from "./ConnectionNotice";
import { failedSaveToast } from "./page/page-save-alerts";
import { tryingAgainIn, unableToSave } from "./page/save-sentences";

const fileSnapshot: SettingsSnapshot = {
  status: "ok",
  revision: "0".repeat(64),
  client: null,
  values: { ...DEFAULT_SETTING_VALUES, "appearance.theme": "nido-dark" },
  sources: { ...DEFAULT_SETTING_SOURCES, "appearance.theme": "file" },
  issues: [],
};

const meta = {
  title: "Nido/ConnectionNotice",
  tags: ["autodocs"],
  component: ConnectionNotice,
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "The one notice for the whole page while the server can't be reached, fed by every request and stream through `api-connection`. Says which settings the page uses meanwhile. When the server answers again it goes, and every query on screen loads again. Renders nothing visible while the server answers. It shows at the bottom centre: on a phone at the toasts' width, with its top edge showing above any toasts there and its words behind them, and on wider screens as wide as its words. It stays above dialogs, such as the Settings window, which shows no banner of its own meanwhile, and lets clicks through to them. Toasts are in front of it where they overlap it.",
      },
    },
  },
  beforeEach: () => apiConnection.report("unreachable"),
} satisfies Meta<typeof ConnectionNotice>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * `transform-gpu` makes this box the containing block for the fixed notice, so each story keeps its
 * notice inside its own frame on the Docs page.
 */
const inFrame: Story["decorators"] = [
  (Story) => (
    <div className="relative h-32 transform-gpu">
      <Story />
    </div>
  ),
];

export const Unreachable: Story = {
  decorators: inFrame,
  play: async ({ canvasElement }) => {
    const notice = within(canvasElement).getByRole("status");
    await expect(notice).toHaveTextContent(
      "Unable to connect to the server. Using default settings.",
    );
    // The shared Alert's warning style and panel corners, not a pill.
    await expect(notice).toHaveAttribute("data-slot", "alert");
    const panel = document.createElement("div");
    panel.className = "rounded-surface";
    canvasElement.append(panel);
    await expect(getComputedStyle(notice).borderRadius).toBe(getComputedStyle(panel).borderRadius);
    panel.remove();
  },
};

export const UnreachableWithSettingsFile: Story = {
  decorators: [
    ...inFrame,
    (Story) => (
      <SettingsContext.Provider
        value={{ connection: "offline", snapshot: fileSnapshot, ready: true }}
      >
        <Story />
      </SettingsContext.Provider>
    ),
  ],
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("status")).toHaveTextContent(
      "Unable to connect to the server. Using your settings from the last connection.",
    );
  },
};

export const Live: Story = {
  decorators: inFrame,
  beforeEach: () => apiConnection.report("live"),
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("status")).toBeEmptyDOMElement();
  },
};

/** The notice as `App` shows it, on the page itself, with failed saves' toasts. */
function WithFailedSave({ saves = ["Trip plan"] }: { saves?: string[] }) {
  useEffect(() => {
    for (const name of saves) {
      toast.add(
        failedSaveToast({
          id: `failed-save-${name}`,
          title: unableToSave(name),
          line: tryingAgainIn(5),
        }),
      );
    }
    return () => toast.close();
  }, [saves]);
  return (
    <>
      <ConnectionNotice />
      <Toaster />
    </>
  );
}

/** Where the toast and the notice overlap, and whether the toast is the one in front there. */
async function toastInFront() {
  const body = within(document.body);
  const front = await body.findByRole("dialog", { name: "Unable to save “Trip plan”" });
  const notice = body.getByRole("status");
  let overlap = { left: 0, top: 0, right: 0, bottom: 0 };
  await waitFor(() => {
    const toastBox = front.getBoundingClientRect();
    const noticeBox = notice.getBoundingClientRect();
    overlap = {
      left: Math.max(toastBox.left, noticeBox.left),
      top: Math.max(toastBox.top, noticeBox.top),
      right: Math.min(toastBox.right, noticeBox.right),
      bottom: Math.min(toastBox.bottom, noticeBox.bottom),
    };
    expect(overlap.right - overlap.left).toBeGreaterThan(8);
    expect(overlap.bottom - overlap.top).toBeGreaterThan(8);
  });
  // The notice lets clicks through; made hit-testable, the overlap is still the toast's.
  notice.style.setProperty("pointer-events", "auto");
  const there = document.elementFromPoint(
    (overlap.left + overlap.right) / 2,
    (overlap.top + overlap.bottom) / 2,
  );
  notice.style.removeProperty("pointer-events");
  expect(front.contains(there)).toBe(true);
  return { front, notice };
}

const withSettingsFile: Story["decorators"] = [
  (Story) => (
    <SettingsContext.Provider
      value={{ connection: "offline", snapshot: fileSnapshot, ready: true }}
    >
      <Story />
    </SettingsContext.Provider>
  ),
];

/**
 * On a wide screen, from `sm` up, the notice sits at the bottom center and a failed save's toast at
 * the bottom right. At this width they overlap, and the toast is in front.
 */
export const ToastInFrontOnWideScreens: Story = {
  render: () => <WithFailedSave />,
  decorators: withSettingsFile,
  globals: { viewport: { value: "tablet" } },
  play: async () => {
    const { notice } = await toastInFront();
    // Still at the bottom centre, as wide as its words.
    const box = notice.getBoundingClientRect();
    expect((box.left + box.right) / 2).toBeCloseTo(window.innerWidth / 2, 0);
  },
};

/**
 * On a phone the notice sits at the bottom, at the toast's width, with the toast in front. Only the
 * notice's top edge, 12px, shows above the toast, and its words stay behind it.
 */
export const ToastInFrontOnPhones: Story = {
  render: () => <WithFailedSave />,
  decorators: withSettingsFile,
  globals: { viewport: { value: "phone" } },
  play: async () => {
    const { front, notice } = await toastInFront();
    const toastBox = front.getBoundingClientRect();
    const noticeBox = notice.getBoundingClientRect();
    expect(noticeBox.width).toBeCloseTo(toastBox.width, 0);
    expect(noticeBox.left).toBeCloseTo(toastBox.left, 0);
    await waitFor(() => {
      const top = notice.getBoundingClientRect().top;
      expect(front.getBoundingClientRect().top - top).toBeCloseTo(12, 0);
    });
    const words = within(notice).getByText(/^Unable to connect/);
    expect(words.getBoundingClientRect().top).toBeGreaterThanOrEqual(toastBox.top);
  },
};

/** Only the notice's top edge, 12px, shows above the highest toast once nothing moves. */
async function stripAbove(notice: HTMLElement, height: () => number) {
  await waitFor(() => {
    expect(height() - notice.getBoundingClientRect().top).toBeCloseTo(12, 0);
  });
  const words = within(notice).getByText(/^Unable to connect/);
  expect(words.getBoundingClientRect().top).toBeGreaterThanOrEqual(height());
}

/**
 * On a phone with two failed saves, the back toast peeks above the front one and the notice's strip
 * shows above both. When they close, the notice goes back to the bottom.
 */
export const StripAboveTwoToastsOnPhones: Story = {
  render: () => <WithFailedSave saves={["Trip plan", "Packing list"]} />,
  decorators: withSettingsFile,
  globals: { viewport: { value: "phone" } },
  play: async () => {
    const body = within(document.body);
    const front = await body.findByRole("dialog", { name: "Unable to save “Packing list”" });
    const back = await body.findByRole("dialog", { name: "Unable to save “Trip plan”" });
    const notice = body.getByRole("status");
    const highest = () =>
      Math.min(front.getBoundingClientRect().top, back.getBoundingClientRect().top);
    await stripAbove(notice, highest);
    toast.close();
    await waitFor(() => {
      expect(body.queryByRole("dialog")).not.toBeInTheDocument();
      expect(window.innerHeight - notice.getBoundingClientRect().bottom).toBeCloseTo(16, 0);
    });
  },
};

/**
 * With motion allowed on a wide screen, the notice appears in place at the bottom center, on every
 * frame from the first, so it never slides in from the side. The test checks its center, not its
 * left edge, because its width can change as the font loads.
 */
export const AppearsInPlaceOnWideScreens: Story = {
  tags: ["motion"],
  globals: { viewport: { value: "tablet" } },
  beforeEach: () => apiConnection.report("live"),
  play: async ({ canvasElement }) => {
    const notice = within(canvasElement).getByRole("status");
    apiConnection.report("unreachable");
    await waitFor(() => expect(notice).toHaveTextContent(/^Unable to connect/));
    const centres: number[] = [];
    const until = performance.now() + 400;
    while (performance.now() < until) {
      const box = notice.getBoundingClientRect();
      centres.push((box.left + box.right) / 2);
      await new Promise(requestAnimationFrame);
    }
    for (const centre of centres) expect(centre).toBeCloseTo(window.innerWidth / 2, 0);
  },
};
