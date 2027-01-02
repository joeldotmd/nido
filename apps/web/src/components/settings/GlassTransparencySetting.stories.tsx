import type { NidoSettings, SettingsSnapshot } from "@nido/core/settings-contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fireEvent, userEvent, waitFor, within } from "storybook/test";
import { SettingsContext } from "@/settings/settings-context";
import type { SettingsStreamState } from "@/settings/settings-stream";
import { GlassTransparencySetting } from "./GlassTransparencySetting";
import { withFetch, withSettings } from "../../../.storybook/settings-state";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";

function live(values: Partial<NidoSettings> = {}): SettingsStreamState {
  const snapshot: SettingsSnapshot = {
    status: "ok",
    revision: "0".repeat(64),
    client: "web",
    values: { ...DEFAULT_SETTING_VALUES, ...values },
    sources: DEFAULT_SETTING_SOURCES,
    issues: [],
  };
  return { connection: "live", snapshot, ready: true };
}

const meta = {
  title: "Settings/GlassTransparencySetting",
  tags: ["autodocs"],
  component: GlassTransparencySetting,
  render: () => (
    <div className="max-w-2xl">
      <GlassTransparencySetting />
    </div>
  ),
  parameters: {
    docs: {
      description: {
        component:
          "Settings window → Appearance → Surfaces: how see-through glass is, from 0% to 30%, with the percent beside the slider. Dragging previews the percent. Releasing the thumb or pressing an arrow key saves it. With Surface style set to Solid, the row isn't shown.",
      },
    },
  },
} satisfies Meta<typeof GlassTransparencySetting>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Each arrow key moves 5%. Further right is more see-through. */
export const Default: Story = {
  beforeEach: withFetch(async () => new Response("{}", { status: 200 })),
  decorators: [withSettings(live())],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // The thumb stays hidden until the slider has measured its track.
    const slider = await canvas.findByRole("slider", { name: "Transparency" });
    await expect(slider).toHaveAttribute("aria-valuetext", "15%");
    await expect(slider).toHaveAccessibleDescription(
      "Choose how much shows through menus, floating buttons, and the message box.",
    );
    await expect(canvas.getByText("15%")).toBeVisible();
    const track = canvasElement.querySelector("[data-slot=slider]")!;
    const box = () => {
      const { left, width } = track.getBoundingClientRect();
      return { left, width };
    };
    const before = box();
    slider.focus();
    await userEvent.keyboard("{Home}");
    await waitFor(() => expect(canvas.getByText("0%")).toBeVisible());
    // A shorter percent doesn't move or resize the slider.
    await expect(box()).toEqual(before);
    await userEvent.keyboard("{End}");
    await waitFor(() => expect(canvas.getByText("30%")).toBeVisible());
  },
};

const pointer = (target: Element, type: string, x: number) => {
  const { top, height } = target.getBoundingClientRect();
  const at = { clientX: x, clientY: top + height / 2, pointerId: 1, pointerType: "mouse" };
  return fireEvent(
    target,
    new PointerEvent(type, { ...at, bubbles: true, buttons: type === "pointerup" ? 0 : 1 }),
  );
};

/** Presses the slider's right end, which previews 30%. */
async function pressRightEnd(canvasElement: HTMLElement) {
  await within(canvasElement).findByRole("slider", { name: "Transparency" });
  const control = canvasElement.querySelector(
    "[data-base-ui-slider-control], [data-slot=slider] > div",
  )!;
  const { right } = control.getBoundingClientRect();
  await pointer(control, "pointerdown", right - 4);
  return control;
}

/** Dragging changes only the percent. Releasing saves it once. */
export const Dragging: Story = {
  beforeEach: withFetch(async () => new Response("{}", { status: 200 })),
  decorators: [withSettings(live())],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const control = await pressRightEnd(canvasElement);
    await waitFor(() => expect(canvas.getByText("30%")).toBeVisible());
    const { left } = control.getBoundingClientRect();
    await pointer(control, "pointermove", left + 4);
    await waitFor(() => expect(canvas.getByText("0%")).toBeVisible());
    await expect(globalThis.fetch).not.toHaveBeenCalled();
    await pointer(control, "pointerup", left + 4);
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(1));
    await expect(globalThis.fetch).toHaveBeenCalledWith(
      "/v1/settings",
      expect.objectContaining({
        body: '{"set":{"appearance.glassTransparency":0},"client":"web"}',
      }),
    );
    await expect(canvas.getByText("0%")).toBeVisible();
  },
};

/** When the connection drops during a drag, the row goes back to the saved percent. */
export const DragInterrupted: Story = {
  beforeEach: withFetch(async () => new Response("{}", { status: 200 })),
  render: function Render() {
    const [connection, setConnection] = useState<"live" | "offline">("live");
    return (
      <SettingsContext.Provider value={{ ...live(), connection }}>
        <div className="max-w-2xl">
          <GlassTransparencySetting />
          <button onClick={() => setConnection(connection === "live" ? "offline" : "live")}>
            Change connection
          </button>
        </div>
      </SettingsContext.Provider>
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const control = await pressRightEnd(canvasElement);
    await waitFor(() => expect(canvas.getByText("30%")).toBeVisible());
    const change = canvas.getByRole("button", { name: "Change connection" });
    await fireEvent.click(change);
    await waitFor(() => expect(canvas.getByText("15%")).toBeVisible());
    await pointer(control, "pointerup", control.getBoundingClientRect().right - 4);
    await fireEvent.click(change);
    await waitFor(() => expect(canvas.getByRole("slider")).toBeEnabled());
    await expect(canvas.getByText("15%")).toBeVisible();
    await expect(globalThis.fetch).not.toHaveBeenCalled();
  },
};

/** Until settings load, a placeholder takes the slider's place. */
export const Connecting: Story = {
  decorators: [withSettings({ connection: "connecting", snapshot: null, ready: false })],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Transparency")).toBeVisible();
    await expect(canvas.queryByRole("slider")).not.toBeInTheDocument();
    await expect(canvasElement.querySelector("[data-slot=skeleton]")).toBeVisible();
  },
};

/** Offline, the slider keeps the saved percent and is turned off. Its description says why. */
export const Offline: Story = {
  decorators: [withSettings({ ...live(), connection: "offline" })],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const slider = await canvas.findByRole("slider", { name: "Transparency" });
    await expect(slider).toBeDisabled();
    await expect(slider).toHaveAttribute("aria-valuetext", "15%");
    await expect(slider).toHaveAccessibleDescription(
      expect.stringContaining("Unable to connect to the server."),
    );
  },
};

/** A failed save goes back to the saved percent and says why. */
export const SaveFailed: Story = {
  beforeEach: withFetch(async () => {
    throw new TypeError("Failed to fetch");
  }),
  decorators: [withSettings(live())],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    (await canvas.findByRole("slider", { name: "Transparency" })).focus();
    await userEvent.keyboard("{ArrowRight}");
    await waitFor(() => expect(canvas.getByRole("alert")).toBeVisible());
    await expect(canvas.getByText("15%")).toBeVisible();
  },
};

/** Solid has no glass, so there's nothing to adjust. */
export const Solid: Story = {
  decorators: [withSettings(live({ "appearance.surfaceStyle": "solid" }))],
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole("slider")).not.toBeInTheDocument();
  },
};
