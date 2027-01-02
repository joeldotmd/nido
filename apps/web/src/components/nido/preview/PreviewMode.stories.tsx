import type { PreviewKind } from "@nido/core/content-contract";
import type { SettingsSnapshot } from "@nido/core/settings-contract";
import type { Decorator, Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { DataSourceProvider } from "@/api/data-source";
import { SettingsContext } from "@/settings/settings-context";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";
import { demoItem } from "../../../../.storybook/demo-items";
import { withWorkspace } from "../../../../.storybook/story-router";
import { useEffect, useState } from "react";
import { contentKind } from "../item-labels";
import type { KnownItem } from "../known-item";
import { PreviewMode } from "./PreviewMode";

const meta = {
  title: "Nido/PreviewMode",
  component: PreviewMode,
  tags: ["autodocs"],
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "A demo Nest file in the viewer Core's preview kind picks, filling the whole area under the bar, with its title for screen readers only. Images, SVGs (as images, so their scripts don't run), PDFs, audio and video show in one frame, a region named after the file, on the background and with the edge the Preview settings pick; a placeholder covers it until the browser has drawn the file. An image or SVG opens at Opening zoom (by default, an image larger than the area fits it and a smaller one keeps its own size, while an SVG fits), with Preview controls to zoom it: buttons, the zoom field, Ctrl or ⌘ with the wheel, a pinch, a double-click or the keys while the frame has focus; once larger than the area, it can be dragged or panned with the wheel. A checkerboard, or the fill the Transparent images setting picks, shows behind transparent parts. A video zooms as an image does and plays with Preview controls of its own: Play, the Timeline and Full screen always, with Time, Volume, Captions (when a `.vtt` file sits beside it), Playback speed, Picture in picture and Loop shown or kept in More controls. Audio plays with the same Preview controls, less what only a video has: Play, the Timeline and Time always, with Volume, Playback speed and Loop shown or kept in More controls. Above them, the cover with the title and artist, or the file's icon and name, as Audio artwork picks; the Timeline is the file's waveform unless Audio timeline picks the progress bar. PDFs open in Nido's own reader, with page, zoom, search and thumbnail controls. Everything else, HTML included where no API seals it, and any file the browser can't show, gets the file card with Download, centered. These stories also cover the viewers in `preview-viewers`.",
      },
      story: { inline: false, height: "40rem" },
    },
  },
  decorators: [
    withWorkspace,
    // The page's area under the bar, which Preview fills.
    (Story) => (
      <div className="h-dvh">
        <Story />
      </div>
    ),
  ],
  args: { item: demoItem("resources/samples/sample.png"), title: "sample.png" },
} satisfies Meta<typeof PreviewMode>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * How long a story waits for its file to be drawn. That's well under a second on an idle machine
 * but can be several on a busy CI runner, so the wait ends when the file is drawn, within the 30s a
 * story gets.
 */
const DRAW_TIMEOUT = 25_000;

/** Waits until the placeholder is gone and the viewer and its controls are visible. */
async function drawn(canvasElement: HTMLElement) {
  await waitFor(
    () => {
      expect(canvasElement.querySelector('[data-slot="skeleton"]')).toBeNull();
      const viewer = canvasElement.querySelector("[data-fills-area] > div");
      expect(viewer).not.toBeNull();
      // What sits inside a video is never drawn, so has no style.
      for (const part of [viewer!, ...viewer!.querySelectorAll("*:not(video *)")]) {
        expect(getComputedStyle(part).visibility).toBe("visible");
      }
    },
    { timeout: DRAW_TIMEOUT },
  );
}

/** `[left, top, width, height]` of `box`, in whole pixels. */
const rect = (box: Element) => {
  const { left, top, width, height } = box.getBoundingClientRect();
  return [left, top, width, height].map(Math.round);
};

/** Where `box`'s center sits from `area`'s, in whole pixels; less than a pixel counts as 0. */
function offCenter(area: Element, box: Element): number[] {
  const a = area.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  return [
    b.left + b.width / 2 - (a.left + a.width / 2),
    b.top + b.height / 2 - (a.top + a.height / 2),
  ].map((offset) => Math.trunc(offset) || 0);
}

/** The Preview settings at their defaults, with `values` over them. */
function withPreviewSettings(values: Partial<SettingsSnapshot["values"]>): Decorator {
  const snapshot: SettingsSnapshot = {
    status: "ok",
    revision: null,
    client: "web",
    values: { ...DEFAULT_SETTING_VALUES, ...values },
    sources: DEFAULT_SETTING_SOURCES,
    issues: [],
  };
  return (Story) => (
    <SettingsContext value={{ connection: "live", snapshot, ready: true }}>
      <Story />
    </SettingsContext>
  );
}

/**
 * A 32×32 image keeps its own size, centered in the frame, on the page's background with the
 * Shadow edge: the defaults.
 */
export const Image: Story = {
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    const frame = canvas.getByRole("region", { name: "sample.png" });
    await expect(frame).toHaveAttribute("data-background", "page");
    await expect(getComputedStyle(frame).borderRadius).toBe("0px");
    const image = within(frame).getByRole("img", { name: "sample.png" });
    await expect(image).toBeVisible();
    await expect(rect(image).slice(2)).toEqual([32, 32]);
    await expect(offCenter(frame, image)).toEqual([0, 0]);
    await expect(getComputedStyle(image).boxShadow).not.toBe("none");
    await expect(getComputedStyle(image).borderRadius).toBe("0px");
    await expect(canvas.getByRole("heading", { name: "sample.png" })).toHaveClass("sr-only");
  },
};

/** An image the browser can't show (here, one that isn't there): the file card, with Download. */
export const BrokenImage: Story = {
  args: {
    item: { ...demoItem("resources/samples/sample.png"), name: "broken.png", path: "broken.png" },
    title: "broken.png",
  },
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    await expect(canvas.getByText("Image preview failed.")).toBeVisible();
    await expect(canvas.getByRole("link", { name: "Download" })).toBeVisible();
  },
};

/**
 * An SVG fits the frame by default, 16px in from its edges. This 32×32 one is scaled up even past
 * the largest zoom.
 */
export const Svg: Story = {
  args: { item: demoItem("resources/samples/sample.svg"), title: "sample.svg" },
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    const frame = canvas.getByRole("region", { name: "sample.svg" });
    const image = within(frame).getByRole("img", { name: "sample.svg" });
    const [, , width, height] = rect(frame);
    const side = Math.min(width!, height!) - 32;
    // It's placed once the area's size is known, just after it's drawn.
    await waitFor(() => expect(rect(image).slice(2)).toEqual([side, side]));
    await expect(offCenter(frame, image)).toEqual([0, 0]);
  },
};

const photo = { item: demoItem("resources/samples/photo.png"), title: "photo.png" };

/** The zoom field's value, as a number. */
const zoomOf = (canvas: HTMLElement) =>
  Number(
    within(canvas)
      .getByRole<HTMLInputElement>("combobox", { name: "Zoom level" })
      .value.replace("%", ""),
  );

/**
 * Move the pointer first because the controls may have reached their 2s idle timeout on busy
 * runners.
 */
async function clickControl(canvasElement: HTMLElement, name: string) {
  const toolbar = within(canvasElement).getByRole("toolbar", { name: "Preview controls" });
  await userEvent.hover(canvasElement.querySelector("[data-zoom-surface]")!);
  await waitFor(() => expect(toolbar).toHaveAttribute("data-shown", "true"));
  await userEvent.click(within(toolbar).getByRole("button", { name }));
}

/**
 * A 2000 × 1500 photo fits the frame, and the controls show its dimensions and size. Zoom in steps
 * to the next zoom, around the frame's center.
 */
export const ZoomControls: Story = {
  args: photo,
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    const frame = canvas.getByRole("region", { name: "photo.png" });
    const image = within(frame).getByRole("img", { name: "photo.png" });
    const toolbar = canvas.getByRole("toolbar", { name: "Preview controls" });
    await expect(within(toolbar).getByText(/^2000 by 1500 pixels, /)).toHaveClass("sr-only");
    await waitFor(() => expect(zoomOf(canvasElement)).toBeLessThan(100));
    const before = rect(image)[2]!;
    await clickControl(canvasElement, "Zoom in");
    await waitFor(() => expect(rect(image)[2]).toBeGreaterThan(before));
    await expect(offCenter(frame, image)).toEqual([0, 0]);
  },
};

/** Ctrl with the wheel zooms the photo at the pointer, in proportion to the turn. */
export const WheelZoomAtThePointer: Story = {
  args: photo,
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    const frame = canvas.getByRole("region", { name: "photo.png" });
    const surface = frame.querySelector("[data-zoom-surface]")!;
    await waitFor(() => expect(zoomOf(canvasElement)).toBeLessThan(100));
    const before = zoomOf(canvasElement);
    const box = frame.getBoundingClientRect();
    const wheelInit = {
      deltaY: -100,
      ctrlKey: true,
      clientX: box.left + box.width / 2,
      clientY: box.top + box.height / 4,
      bubbles: true,
      cancelable: true,
    };
    const wheel = new WheelEvent("wheel", wheelInit);
    surface.dispatchEvent(wheel);
    await expect(wheel.defaultPrevented).toBe(true);
    // The field rounds to a whole percent, so within one of 125% of what it was.
    await waitFor(() =>
      expect(Math.abs(zoomOf(canvasElement) - before * 1.25)).toBeLessThanOrEqual(1),
    );
    // Two more turns make it taller than the area; zoomed toward the pointer, above center, the
    // photo moved down.
    for (let turn = 0; turn < 2; turn++) {
      // Each turn waits for its own zoom, not one an earlier turn already passed.
      const last = zoomOf(canvasElement);
      surface.dispatchEvent(new WheelEvent("wheel", wheelInit));
      await waitFor(() => expect(zoomOf(canvasElement)).toBeGreaterThan(last * 1.2));
    }
    const image = within(frame).getByRole("img", { name: "photo.png" });
    await waitFor(() => expect(offCenter(frame, image)[1]).toBeGreaterThan(0));
  },
};

/** With focus on the frame, 0 goes to 100% and F fits again; a double-click switches too. */
export const KeysAndDoubleClick: Story = {
  args: photo,
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    const frame = canvas.getByRole("region", { name: "photo.png" });
    await waitFor(() => expect(zoomOf(canvasElement)).toBeLessThan(100));
    const fitted = zoomOf(canvasElement);
    frame.focus();
    await userEvent.keyboard("0");
    await waitFor(() => expect(zoomOf(canvasElement)).toBe(100));
    await userEvent.keyboard("f");
    await waitFor(() => expect(zoomOf(canvasElement)).toBe(fitted));
    await userEvent.dblClick(frame.querySelector("[data-zoom-surface]")!);
    await waitFor(() => expect(zoomOf(canvasElement)).toBe(100));
  },
};

/** In an area narrower than 560px, the controls keep − % +, with the rest in More controls. */
export const NarrowArea: Story = {
  args: photo,
  decorators: [
    (Story) => (
      <div className="h-dvh w-[390px]">
        <Story />
      </div>
    ),
  ],
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    const toolbar = canvas.getByRole("toolbar", { name: "Preview controls" });
    await expect(within(toolbar).queryByText(/^2000 by 1500 pixels/)).toBeNull();
    await expect(within(toolbar).getByRole("button", { name: "More controls" })).toBeVisible();
    const frame = canvas.getByRole("region", { name: "photo.png" });
    await expect(toolbar.getBoundingClientRect().width).toBeLessThanOrEqual(
      frame.getBoundingClientRect().width - 32,
    );
  },
};

/** Docked controls take a bar of their own under the file, which fits the space above it. */
export const DockedControls: Story = {
  args: photo,
  decorators: [withPreviewSettings({ "preview.controlsLayout": "docked" })],
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    const frame = canvas.getByRole("region", { name: "photo.png" });
    const image = within(frame).getByRole("img", { name: "photo.png" });
    const toolbar = canvas.getByRole("toolbar", { name: "Preview controls" });
    await waitFor(() =>
      expect(image.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        toolbar.getBoundingClientRect().top,
      ),
    );
  },
};

/** In the Dark theme, the controls' glass follows it. */
export const ZoomControlsDark: Story = {
  args: photo,
  globals: { theme: "dark" },
  play: async ({ canvasElement }) => {
    await drawn(canvasElement);
  },
};

/** With motion allowed and Animate zoom on, a button zoom eases. */
export const ZoomEases: Story = {
  args: photo,
  tags: ["motion"],
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    const image = canvas.getByRole("img", { name: "photo.png" });
    await waitFor(() => expect(zoomOf(canvasElement)).toBeLessThan(100));
    await clickControl(canvasElement, "Zoom in");
    await waitFor(() => expect(getComputedStyle(image).transitionProperty).toContain("width"));
    await expect(getComputedStyle(image).transitionDuration).not.toBe("0s");
  },
};

/** Wait for first paint because opening the first PDF also loads pdf.js and its worker. */
async function pdfDrawn(canvasElement: HTMLElement) {
  await waitFor(
    () => {
      expect(canvasElement.querySelector('[data-slot="skeleton"]')).toBeNull();
      const page = canvasElement.querySelector(".nido-pdf canvas");
      expect(page).not.toBeNull();
      expect(getComputedStyle(page!).visibility).toBe("visible");
    },
    { timeout: DRAW_TIMEOUT },
  );
}

/** Nido's own PDF reader over the whole frame, with the page field among the controls. */
export const Pdf: Story = {
  args: { item: demoItem("resources/samples/sample.pdf"), title: "sample.pdf" },
  play: async ({ canvasElement, canvas }) => {
    await pdfDrawn(canvasElement);
    const frame = canvas.getByRole("region", { name: "sample.pdf" });
    await expect(rect(frame.querySelector(".nido-pdf")!)).toEqual(rect(frame));
    await expect(frame.querySelector("iframe")).toBeNull();
    // On CI the page field and the zoom field were once missing while the rest of the toolbar
    // showed, for a reason not yet known. Waiting a moment for the field rules out a late draw.
    await expect(await canvas.findByRole("spinbutton", { name: "Page number" })).toHaveAttribute(
      "aria-valuetext",
      "Page 1 of 1",
    );
  },
};

const clip = { item: demoItem("resources/samples/clip.webm"), title: "clip.webm" };

/** What the frame last read out for screen readers. */
const announced = (frame: HTMLElement) => frame.querySelector("[aria-live]")!;

/** The Preview controls toolbar. */
const toolbarOf = (canvasElement: HTMLElement) =>
  within(canvasElement).getByRole("toolbar", { name: "Preview controls" });

/** A 64×64 video keeps its own size, centered and paused, with its controls at the defaults. */
export const Video: Story = {
  args: { item: demoItem("resources/samples/sample.webm"), title: "sample.webm" },
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    const frame = canvas.getByRole("region", { name: "sample.webm" });
    const player = frame.querySelector("video")!;
    await expect(player).toBeVisible();
    await expect(player.paused).toBe(true);
    // The viewer uses 640×360 until the browser reads the video's own size.
    await waitFor(() => expect(rect(player).slice(2)).toEqual([64, 64]));
    await expect(offCenter(frame, player)).toEqual([0, 0]);
    const toolbar = toolbarOf(canvasElement);
    const names = within(toolbar)
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label"));
    // Playback speed, Picture in picture and Loop wait in More controls.
    await expect(names).toEqual([
      "Play",
      "Mute",
      "Zoom out",
      "Zoom in",
      "Full screen",
      "More controls",
    ]);
    await expect(within(toolbar).getByRole("slider", { name: "Timeline" })).toBeVisible();
    await expect(within(toolbar).getByRole("slider", { name: "Volume" })).toBeVisible();
    await expect(within(toolbar).getByRole("combobox", { name: "Zoom level" })).toBeVisible();
    await waitFor(() => expect(within(toolbar).getByText("0:00 / 0:00")).toBeVisible());
    // A file without captions has no Captions control.
    await expect(within(toolbar).queryByRole("button", { name: "Captions" })).toBeNull();
  },
};

/**
 * Mute becomes Unmute and Play becomes Pause. With the frame focused, K pauses and ← and → skip 10
 * seconds, each read out for screen readers.
 */
export const PlayAndKeys: Story = {
  args: clip,
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    const frame = canvas.getByRole("region", { name: "clip.webm" });
    const player = frame.querySelector("video")!;
    const toolbar = toolbarOf(canvasElement);
    // A story's clicks aren't the user's own, so the browser plays only a muted video.
    await userEvent.click(within(toolbar).getByRole("button", { name: "Mute" }));
    await expect(within(toolbar).getByRole("button", { name: "Unmute" })).toBeVisible();
    await userEvent.click(within(toolbar).getByRole("button", { name: "Play" }));
    await waitFor(() => expect(player.paused).toBe(false));
    await expect(within(toolbar).getByRole("button", { name: "Pause" })).toBeVisible();
    frame.focus();
    await userEvent.keyboard("k");
    await waitFor(() => expect(player.paused).toBe(true));
    await expect(announced(frame)).toHaveTextContent("Paused");
    await userEvent.keyboard("{ArrowRight}");
    await waitFor(() => expect(player.currentTime).toBe(player.duration));
    await expect(announced(frame)).toHaveTextContent("4 seconds of 4 seconds");
    await userEvent.keyboard("{ArrowLeft}");
    await waitFor(() => expect(player.currentTime).toBe(0));
    await expect(announced(frame)).toHaveTextContent("0 seconds of 4 seconds");
  },
};

/**
 * With Volume at 0, the video is silent and the button reads Unmute. Pressing it, or M, brings the
 * sound back at a volume above 0.
 */
export const UnmuteAtZeroVolume: Story = {
  args: clip,
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    const frame = canvas.getByRole("region", { name: "clip.webm" });
    const player = frame.querySelector("video")!;
    const toolbar = toolbarOf(canvasElement);
    const volume = within(toolbar).getByRole("slider", { name: "Volume" });
    volume.focus();
    await userEvent.keyboard("{Home}");
    await waitFor(() => expect(player.volume).toBe(0));
    await expect(player.muted).toBe(false);
    await userEvent.click(within(toolbar).getByRole("button", { name: "Unmute" }));
    await waitFor(() => expect(player.volume).toBeGreaterThan(0));
    await expect(player.muted).toBe(false);
    await expect(within(toolbar).getByRole("button", { name: "Mute" })).toBeVisible();
    volume.focus();
    await userEvent.keyboard("{Home}");
    await waitFor(() => expect(player.volume).toBe(0));
    frame.focus();
    await userEvent.keyboard("m");
    await waitFor(() => expect(player.volume).toBeGreaterThan(0));
    await expect(player.muted).toBe(false);
    await expect(announced(frame)).toHaveTextContent("Unmuted");
  },
};

/**
 * A video with a `.vtt` file beside it gets Captions, off until it's turned on: here with C, while
 * the frame has focus.
 */
export const Captions: Story = {
  args: clip,
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    const frame = canvas.getByRole("region", { name: "clip.webm" });
    const toolbar = toolbarOf(canvasElement);
    const captions = await within(toolbar).findByRole("button", { name: "Captions" });
    await expect(captions).toHaveAttribute("aria-pressed", "false");
    await expect(frame.querySelector("video")!.textTracks[0]!.mode).not.toBe("showing");
    frame.focus();
    await userEvent.keyboard("c");
    await waitFor(() => expect(captions).toHaveAttribute("aria-pressed", "true"));
    await expect(announced(frame)).toHaveTextContent("Captions on");
  },
};

/**
 * Over video, the controls sit in a bar along the video's bottom edge, as wide as the video, and
 * the Timeline takes the room the other controls leave.
 */
export const OverVideo: Story = {
  args: clip,
  decorators: [withPreviewSettings({ "preview.controlsLayout": "over-video" })],
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    const player = canvas.getByRole("region", { name: "clip.webm" }).querySelector("video")!;
    const toolbar = toolbarOf(canvasElement);
    await waitFor(() => {
      const video = player.getBoundingClientRect();
      const bar = toolbar.getBoundingClientRect();
      expect(Math.round(bar.left)).toBe(Math.round(video.left));
      expect(Math.round(bar.width)).toBe(Math.round(video.width));
      expect(Math.round(bar.bottom)).toBe(Math.round(video.bottom));
    });
    // The Timeline grows until the last control reaches the bar's end.
    const buttons = within(toolbar).getAllByRole("button");
    const last = buttons.at(-1)!.getBoundingClientRect();
    await expect(toolbar.getBoundingClientRect().right - last.right).toBeLessThanOrEqual(8);
  },
};

/** The same, in the Dark theme. */
export const OverVideoDark: Story = {
  ...OverVideo,
  globals: { theme: "dark" },
};

/** An open zoom list stays at its field as the bar moves along with a zoomed video. */
export const OverVideoZoomList: Story = {
  args: clip,
  tags: ["!autodocs"],
  decorators: [
    (Story) => (
      <div className="h-[900px] w-[700px]">
        <Story />
      </div>
    ),
    withPreviewSettings({ "preview.controlsLayout": "over-video" }),
  ],
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    const surface = canvasElement.querySelector("[data-zoom-surface]")!;
    const toolbar = toolbarOf(canvasElement);
    const field = within(toolbar).getByRole("combobox", { name: "Zoom level" });
    await userEvent.click(field);
    const list = canvas.getByRole("listbox", { name: "Zoom presets" });
    const gap = () =>
      Math.round(field.getBoundingClientRect().top - list.getBoundingClientRect().bottom);
    await waitFor(() => expect(list).toBeVisible());
    const start = gap();
    const { left, top, width, height } = surface.getBoundingClientRect();
    const bottom = toolbar.getBoundingClientRect().bottom;
    for (let turn = 0; turn < 4; turn++) {
      const before = zoomOf(canvasElement);
      surface.dispatchEvent(
        new WheelEvent("wheel", {
          deltaY: -100,
          ctrlKey: true,
          clientX: left + width / 2,
          clientY: top + height / 2,
          bubbles: true,
          cancelable: true,
        }),
      );
      await waitFor(() => expect(zoomOf(canvasElement)).toBeGreaterThan(before));
      await waitFor(() => expect(gap()).toBe(start));
    }
    await expect(list).toBeVisible();
    await expect(toolbar.getBoundingClientRect().bottom).toBeGreaterThan(bottom + 20);
  },
};

/**
 * With every control shown, picking a Playback speed plays at that speed, and Loop turns looping on
 * for this video.
 */
export const EveryControl: Story = {
  args: clip,
  decorators: [
    withPreviewSettings({
      "preview.controls": {
        ...DEFAULT_SETTING_VALUES["preview.controls"],
        video: ["time", "volume", "captions", "speed", "pip", "loop"],
      },
    }),
  ],
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    const player = canvas.getByRole("region", { name: "clip.webm" }).querySelector("video")!;
    const toolbar = toolbarOf(canvasElement);
    await userEvent.click(within(toolbar).getByRole("button", { name: "Playback speed" }));
    const speeds = await within(document.body).findByRole("menu", { name: "Playback speed" });
    await expect(
      within(speeds)
        .getAllByRole("menuitemradio")
        .map((item) => item.textContent),
    ).toEqual(["0.5×", "0.75×", "1×", "1.25×", "1.5×", "2×"]);
    await userEvent.click(within(speeds).getByRole("menuitemradio", { name: "1.5×" }));
    await waitFor(() => expect(player.playbackRate).toBe(1.5));
    await expect(within(toolbar).getByRole("button", { name: "Playback speed" })).toHaveTextContent(
      "1.5×",
    );
    const loop = within(toolbar).getByRole("button", { name: "Loop" });
    await expect(loop).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(loop);
    await waitFor(() => expect(player.loop).toBe(true));
    await expect(loop).toHaveAttribute("aria-pressed", "true");
  },
};

/**
 * In an area narrower than 560px, the controls keep Play, the Timeline and Full screen. The rest go
 * in More controls, in the toolbar's order.
 */
export const NarrowVideo: Story = {
  args: clip,
  decorators: [
    (Story) => (
      <div className="h-dvh w-[390px]">
        <Story />
      </div>
    ),
  ],
  play: async ({ canvasElement }) => {
    await drawn(canvasElement);
    const toolbar = toolbarOf(canvasElement);
    // The bar settles once it has measured itself, and the duration and captions file arrive.
    const player = canvasElement.querySelector("video")!;
    await waitFor(() => expect(player.duration).toBeGreaterThan(0));
    await waitFor(() =>
      expect(
        within(toolbar)
          .getAllByRole("button")
          .map((button) => button.getAttribute("aria-label")),
      ).toEqual(["Play", "Full screen", "More controls"]),
    );
    await userEvent.click(within(toolbar).getByRole("button", { name: "More controls" }));
    const menu = await within(document.body).findByRole("menu", { name: "More controls" });
    // The menu fades in, so its Time shows a moment after it's there.
    const time = await within(menu).findByText("0:00 / 0:04");
    await waitFor(() => expect(time).toBeVisible());
    await waitFor(() =>
      expect(
        [...menu.querySelectorAll('[role^="menuitem"]')].map((item) => item.textContent),
      ).toEqual([
        "Mute",
        "Captions",
        "Zoom out",
        "Zoom level",
        "Zoom in",
        "Playback speed",
        "Picture in picture",
        "Loop",
      ]),
    );
  },
};

/** An area the story can resize. */
const resizableArea: Decorator = (Story) => (
  <div data-testid="area" className="h-dvh w-[900px]">
    <Story />
  </div>
);

/**
 * As the area narrows, the bar keeps only its essentials rather than run past its edge. It shows
 * every control again once they fit.
 */
export const VideoBarFits: Story = {
  args: clip,
  decorators: [resizableArea],
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    const area = canvas.getByTestId("area");
    const toolbar = toolbarOf(canvasElement);
    const fits = () => {
      const bar = toolbar.getBoundingClientRect();
      expect(toolbar.scrollWidth).toBeLessThanOrEqual(toolbar.clientWidth);
      for (const control of within(toolbar).getAllByRole("button")) {
        expect(control.getBoundingClientRect().right).toBeLessThanOrEqual(bar.right);
      }
    };
    await waitFor(() => expect(within(toolbar).getByText("0:00 / 0:04")).toBeVisible());
    for (const width of [720, 680, 640, 600, 560, 600, 640, 680, 720]) {
      area.style.width = `${width}px`;
      await waitFor(fits);
    }
    area.style.width = "900px";
    await waitFor(() => expect(within(toolbar).getByText("0:00 / 0:04")).toBeVisible());
    fits();
  },
};

/** Over video, the bar is as wide as the video, and keeps to its essentials the same way. */
export const VideoBarFitsOverVideo: Story = {
  ...VideoBarFits,
  decorators: [resizableArea, withPreviewSettings({ "preview.controlsLayout": "over-video" })],
};

/**
 * Narrowed straight from 900px to too narrow for every control, and widened back, the bar shows
 * them all again. It overflows before it's drawn at the new width, and still counts from that
 * width.
 */
export const VideoBarFitsAfterJump: Story = {
  args: clip,
  decorators: [resizableArea],
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    const area = canvas.getByTestId("area");
    const toolbar = toolbarOf(canvasElement);
    await waitFor(() => expect(within(toolbar).getByText("0:00 / 0:04")).toBeVisible());
    area.style.width = "580px";
    await waitFor(() => expect(within(toolbar).queryByText("0:00 / 0:04")).toBeNull());
    area.style.width = "900px";
    await waitFor(() => expect(within(toolbar).getByText("0:00 / 0:04")).toBeVisible());
  },
};

/** With Autoplay videos on, a video starts playing, muted, when it opens. */
export const Autoplay: Story = {
  args: clip,
  decorators: [withPreviewSettings({ "preview.autoplayVideos": true })],
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    const player = canvas.getByRole("region", { name: "clip.webm" }).querySelector("video")!;
    await waitFor(() => expect(player.paused).toBe(false));
    await expect(player.muted).toBe(true);
    await expect(
      within(toolbarOf(canvasElement)).getByRole("button", { name: "Unmute" }),
    ).toBeInTheDocument();
  },
};

/** With Loop video and audio on, a video loops, and its Loop control starts pressed. */
export const LoopSetting: Story = {
  args: clip,
  decorators: [
    withPreviewSettings({
      "preview.loop": true,
      "preview.controls": { ...DEFAULT_SETTING_VALUES["preview.controls"], video: ["loop"] },
    }),
  ],
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    const player = canvas.getByRole("region", { name: "clip.webm" }).querySelector("video")!;
    await expect(player.loop).toBe(true);
    await expect(
      within(toolbarOf(canvasElement)).getByRole("button", { name: "Loop" }),
    ).toHaveAttribute("aria-pressed", "true");
  },
};

const song = { item: demoItem("resources/samples/song.mp3"), title: "song.mp3" };

/** The names of the buttons in the Preview controls toolbar, in order. */
const buttonsOf = (toolbar: HTMLElement) =>
  within(toolbar)
    .getAllByRole("button")
    .map((button) => button.getAttribute("aria-label"));

/**
 * An audio file with a cover shows the cover, its title and artist, and the default controls, with
 * the file's waveform as the Timeline.
 */
export const Audio: Story = {
  args: song,
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    const frame = canvas.getByRole("region", { name: "song.mp3" });
    await expect(await within(frame).findByRole("img", { name: "Cover art" })).toBeVisible();
    await expect(within(frame).getByText("Evening Walk")).toBeVisible();
    await expect(within(frame).getByText("Nido Sample Band")).toBeVisible();
    const player = frame.querySelector("audio")!;
    await expect(player.paused).toBe(true);
    const toolbar = toolbarOf(canvasElement);
    // Playback speed and Loop wait in More controls.
    await expect(buttonsOf(toolbar)).toEqual(["Play", "Mute", "More controls"]);
    await expect(within(toolbar).getByRole("slider", { name: "Timeline" })).toBeVisible();
    await expect(within(toolbar).getByRole("slider", { name: "Volume" })).toBeVisible();
    await waitFor(() => expect(within(toolbar).getByText("0:00 / 0:06")).toBeVisible());
    // The waveform's bars, once the file is decoded, fill the Timeline.
    await waitFor(() => expect(toolbar.querySelector('[data-waveform="ready"]')).not.toBeNull(), {
      timeout: DRAW_TIMEOUT,
    });
    await expect(toolbar.querySelectorAll("[data-waveform] rect").length).toBeGreaterThan(0);
    // A 2 px bar needs a vertical radius of 1 px to round just the ends, whatever its height.
    const bar = toolbar.querySelector("[data-waveform] rect")!;
    await expect(getComputedStyle(bar).ry).toBe("1px");
  },
};

/** The same, in the Dark theme. */
export const AudioDark: Story = {
  ...Audio,
  globals: { theme: "dark" },
};

/** An audio file without a cover shows its icon and name. */
export const AudioWithoutCover: Story = {
  args: { item: demoItem("resources/samples/sample.ogg"), title: "sample.ogg" },
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    const frame = canvas.getByRole("region", { name: "sample.ogg" });
    await expect(await within(frame).findByText("sample.ogg")).toBeVisible();
    await expect(within(frame).queryByRole("img", { name: "Cover art" })).toBeNull();
  },
};

/** With Audio artwork set to Icon and name, even a file with a cover shows its icon and name. */
export const AudioIconAndName: Story = {
  args: song,
  decorators: [withPreviewSettings({ "preview.audioArtwork": "icon-and-name" })],
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    const frame = canvas.getByRole("region", { name: "song.mp3" });
    await expect(within(frame).getByText("song.mp3")).toBeVisible();
    await expect(within(frame).queryByRole("img", { name: "Cover art" })).toBeNull();
  },
};

/** With Audio timeline set to Progress bar, the Timeline is the thin bar a video has. */
export const AudioProgressBar: Story = {
  args: song,
  decorators: [withPreviewSettings({ "preview.audioTimeline": "progress-bar" })],
  play: async ({ canvasElement }) => {
    await drawn(canvasElement);
    const toolbar = toolbarOf(canvasElement);
    await waitFor(() => expect(within(toolbar).getByText("0:00 / 0:06")).toBeVisible());
    await expect(within(toolbar).getByRole("slider", { name: "Timeline" })).toBeVisible();
    await expect(toolbar.querySelector("[data-waveform]")).toBeNull();
  },
};

/** What the page fetched while a story ran, by URL. */
const fetched: string[] = [];
function recordFetches() {
  const original = window.fetch;
  fetched.length = 0;
  window.fetch = (input, init) => {
    fetched.push(input instanceof Request ? input.url : String(input));
    return original(input, init);
  };
  return () => {
    window.fetch = original;
  };
}

/** A file over 50 MB gets the thin bar, however short, without downloading it for a waveform. */
export const AudioOverSizeLimit: Story = {
  args: { ...song, item: { ...song.item, size: 60 * 1_048_576 } },
  beforeEach: recordFetches,
  play: async ({ canvasElement }) => {
    await drawn(canvasElement);
    const toolbar = toolbarOf(canvasElement);
    await waitFor(() => expect(within(toolbar).getByText("0:00 / 0:06")).toBeVisible());
    await expect(within(toolbar).getByRole("slider", { name: "Timeline" })).toBeVisible();
    await expect(toolbar.querySelector("[data-waveform]")).toBeNull();
    await expect(fetched.filter((url) => url.includes("/raw?"))).toEqual([]);
  },
};

/**
 * With the frame focused, ← and → skip 10 seconds and M mutes, each read out for screen readers.
 * The browser won't play audio from a story's clicks, so the end-to-end tests play it.
 */
export const AudioKeys: Story = {
  args: song,
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    const frame = canvas.getByRole("region", { name: "song.mp3" });
    const player = frame.querySelector("audio")!;
    const toolbar = toolbarOf(canvasElement);
    await waitFor(() => expect(within(toolbar).getByText("0:00 / 0:06")).toBeVisible());
    frame.focus();
    await userEvent.keyboard("{ArrowRight}");
    await waitFor(() => expect(player.currentTime).toBe(player.duration));
    await expect(announced(frame)).toHaveTextContent("6 seconds of 6 seconds");
    await userEvent.keyboard("{ArrowLeft}");
    await waitFor(() => expect(player.currentTime).toBe(0));
    await expect(announced(frame)).toHaveTextContent("0 seconds of 6 seconds");
    await userEvent.keyboard("m");
    await waitFor(() => expect(player.muted).toBe(true));
    await expect(announced(frame)).toHaveTextContent("Muted");
    await expect(within(toolbar).getByRole("button", { name: "Unmute" })).toBeVisible();
  },
};

/** Docked, the controls sit in a bar under the cover, which keeps clear of it. */
export const AudioDocked: Story = {
  args: song,
  decorators: [withPreviewSettings({ "preview.controlsLayout": "docked" })],
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    const frame = canvas.getByRole("region", { name: "song.mp3" });
    const cover = await within(frame).findByRole("img", { name: "Cover art" });
    const toolbar = toolbarOf(canvasElement);
    await waitFor(() =>
      expect(cover.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        toolbar.getBoundingClientRect().top,
      ),
    );
  },
};

/**
 * In an area narrower than 560px, audio's controls keep Play, the Timeline and Time, with the rest
 * in More controls.
 */
export const NarrowAudio: Story = {
  args: song,
  decorators: [
    (Story) => (
      <div className="h-dvh w-[390px]">
        <Story />
      </div>
    ),
  ],
  play: async ({ canvasElement }) => {
    await drawn(canvasElement);
    const toolbar = toolbarOf(canvasElement);
    await waitFor(() => expect(within(toolbar).getByText("0:00 / 0:06")).toBeVisible());
    await waitFor(() => expect(buttonsOf(toolbar)).toEqual(["Play", "More controls"]));
    await expect(within(toolbar).getByRole("slider", { name: "Timeline" })).toBeVisible();
    await userEvent.click(within(toolbar).getByRole("button", { name: "More controls" }));
    const menu = await within(document.body).findByRole("menu", { name: "More controls" });
    await waitFor(() =>
      expect(
        [...menu.querySelectorAll('[role^="menuitem"]')].map((item) => item.textContent),
      ).toEqual(["Mute", "Playback speed", "Loop"]),
    );
  },
};

/** Narrowed straight from 900px to 400px and widened back, audio's bar shows Mute again. */
export const AudioBarFitsAfterJump: Story = {
  args: song,
  decorators: [resizableArea],
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    const area = canvas.getByTestId("area");
    const toolbar = toolbarOf(canvasElement);
    await waitFor(() => expect(within(toolbar).getByText("0:00 / 0:06")).toBeVisible());
    await expect(buttonsOf(toolbar)).toEqual(["Play", "Mute", "More controls"]);
    area.style.width = "400px";
    await waitFor(() => expect(buttonsOf(toolbar)).toEqual(["Play", "More controls"]));
    area.style.width = "900px";
    await waitFor(() => expect(buttonsOf(toolbar)).toEqual(["Play", "Mute", "More controls"]));
  },
};

/** A video the browser can't play (here, one that isn't there): the file card, with Download. */
export const BrokenVideo: Story = {
  args: {
    item: {
      ...demoItem("resources/samples/sample.webm"),
      name: "broken.webm",
      path: "broken.webm",
    },
    title: "broken.webm",
  },
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    await expect(canvas.getByText("Video playback failed.")).toBeVisible();
    await expect(canvas.getByRole("link", { name: "Download" })).toBeVisible();
  },
};

/** An audio file the browser can't play: the file card, with Download. */
export const BrokenAudio: Story = {
  args: {
    item: { ...demoItem("resources/samples/sample.ogg"), name: "broken.ogg", path: "broken.ogg" },
    title: "broken.ogg",
  },
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    await expect(canvas.getByText("Audio playback failed.")).toBeVisible();
    await expect(canvas.getByRole("link", { name: "Download" })).toBeVisible();
  },
};

/** The checkerboard behind an image follows the theme: light here. */
export const CheckerboardLight: Story = {
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    const image = canvas.getByRole("img", { name: "sample.png" });
    const style = getComputedStyle(image);
    await expect(style.backgroundImage).toContain("repeating-conic-gradient");
    await expect(style.backgroundSize).toBe("32px 32px");
    await expect(style.getPropertyValue("--checker-b").trim()).toBe("#e6e6e6");
  },
};

/** In dark themes, the checkerboard is dark, and the Shadow edge darker. */
export const CheckerboardDark: Story = {
  globals: { theme: "dark" },
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    const image = canvas.getByRole("img", { name: "sample.png" });
    await expect(getComputedStyle(image).getPropertyValue("--checker-b").trim()).toBe("#232323");
    await expect(getComputedStyle(image).boxShadow).toContain("0.55");
  },
};

/** A solid fill picked in Transparent images, the same in every theme. */
export const GrayBehindTransparentImages: Story = {
  decorators: [withPreviewSettings({ "preview.transparentImages": "gray" })],
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    const image = canvas.getByRole("img", { name: "sample.png" });
    await expect(getComputedStyle(image).backgroundColor).toBe("rgb(118, 118, 118)");
    await expect(getComputedStyle(image).backgroundImage).toBe("none");
  },
};

/** The Dark background rounds the frame's corners, and the Border edge turns light on it. */
export const DarkBackgroundWithBorder: Story = {
  args: { item: demoItem("resources/samples/sample.svg"), title: "sample.svg" },
  decorators: [withPreviewSettings({ "preview.background": "dark", "preview.edge": "border" })],
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    const frame = canvas.getByRole("region", { name: "sample.svg" });
    await expect(getComputedStyle(frame).backgroundColor).toBe("rgb(11, 11, 11)");
    await expect(getComputedStyle(frame).borderRadius).toBe("26px");
    const image = within(frame).getByRole("img", { name: "sample.svg" });
    await expect(getComputedStyle(image).outlineColor).toBe("rgba(255, 255, 255, 0.12)");
    await expect(getComputedStyle(image).boxShadow).toBe("none");
  },
};

/** The Subtle background rounds the frame's corners too; with None, the file has no edge. */
export const SubtleBackgroundWithNoEdge: Story = {
  decorators: [withPreviewSettings({ "preview.background": "subtle", "preview.edge": "none" })],
  play: async ({ canvasElement, canvas }) => {
    await drawn(canvasElement);
    const frame = canvas.getByRole("region", { name: "sample.png" });
    await expect(getComputedStyle(frame).borderRadius).toBe("26px");
    const image = within(frame).getByRole("img", { name: "sample.png" });
    await expect(getComputedStyle(image).boxShadow).toBe("none");
    await expect(getComputedStyle(image).outlineStyle).toBe("none");
  },
};

/** Stories have no API to seal an HTML file, so it shows the file card, centered, as on `/demo`. */
export const Html: Story = {
  args: { item: demoItem("resources/samples/sample.html"), title: "sample.html" },
  play: async ({ canvasElement, canvas }) => {
    await expect(canvas.getByRole("link", { name: "Download" })).toBeVisible();
    await expect(canvas.queryByRole("region")).toBeNull();
    const area = canvasElement.querySelector("[data-fills-area]")!;
    const card = canvas.getByText("sample.html", { selector: "p" }).closest(".rounded-viewer")!;
    await expect(offCenter(area, card)).toEqual([0, 0]);
  },
};

/** A file Nido doesn't show: the file card with Download, centered in the area. */
export const Archive: Story = {
  args: { item: demoItem("resources/samples/sample.zip"), title: "sample.zip" },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("link", { name: "Download" })).toBeVisible();
  },
};

/** As in the app: an API that seals HTML files, so they fill the whole area. */
const withSealedHtml: Decorator = (Story) => (
  <DataSourceProvider liveChanges={false} sealedHtml moves={false}>
    <Story />
  </DataSourceProvider>
);

const loading = (preview: PreviewKind | null): Story => ({
  args: {
    item: null,
    title: null,
    known: {
      name: null,
      title: null,
      nameLength: 10,
      path: null,
      kind: null,
      modes: { modes: ["preview"], preview },
      size: null,
      children: null,
      seed: "",
    },
  },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector('[data-slot="skeleton"]')).not.toBeNull();
    await expect(within(canvasElement).queryByRole("heading")).toBeNull();
  },
});

/** While an image loads: one placeholder over the whole area, as for an HTML file. */
export const LoadingImage = loading("image");
/** While an SVG loads: the same placeholder. */
export const LoadingSvg = loading("svg");
/** While a PDF loads: the same placeholder. */
export const LoadingPdf = loading("pdf");
/** While an audio file loads: the same placeholder. */
export const LoadingAudio = loading("audio");
/** While a video loads: the same placeholder. */
export const LoadingVideo = loading("video");
/** While a file Nido doesn't show loads, or one of unknown kind: the file card. */
export const LoadingFileCard = loading(null);
/** While an HTML file loads: one placeholder over the whole area, as its frame takes. */
export const LoadingHtml: Story = { ...loading("html"), decorators: [withSealedHtml] };

/** What memory knows of `path`'s file: its name, kind and preview kind. */
function knownFile(path: string): KnownItem {
  const item = demoItem(path);
  return {
    name: item.name,
    title: item.name,
    nameLength: item.name.length,
    path,
    kind: contentKind(item),
    modes: { modes: ["preview"], preview: item.preview },
    size: item.size,
    children: null,
    seed: "",
  };
}

/** `path`'s file loading (left) and loaded (right), each in an area of the same size. */
function LoadsInPlace({ path }: { path: string }) {
  const item = demoItem(path);
  const shared = { title: item.name };
  return (
    <div className="grid h-dvh grid-cols-2 gap-4">
      <div data-testid="loading" className="h-full overflow-hidden">
        <PreviewMode item={null} known={knownFile(path)} {...shared} />
      </div>
      <div data-testid="loaded" className="h-full overflow-hidden">
        <PreviewMode item={item} {...shared} />
      </div>
    </div>
  );
}

/** Where `frame` sits in its area, `[left, top, width, height]`, in whole pixels. */
function placeIn(area: HTMLElement, frame: Element): number[] {
  const box = frame.getBoundingClientRect();
  const origin = area.getBoundingClientRect();
  return [box.left - origin.left, box.top - origin.top, box.width, box.height].map(Math.round);
}

/**
 * An HTML file's placeholder is its frame's whole area, with nothing drawn inside it, and it stays
 * until the file has loaded.
 */
export const HtmlLoadsInPlace: Story = {
  decorators: [withSealedHtml],
  render: () => <LoadsInPlace path="resources/samples/sample.html" />,
  play: async ({ canvas }) => {
    const loading = canvas.getByTestId("loading");
    const loaded = canvas.getByTestId("loaded");
    // No header: the title is for screen readers only, so the frame is the only placeholder.
    const placeholders = loading.querySelectorAll('[data-slot="skeleton"]');
    await expect(placeholders).toHaveLength(1);
    await expect(placeholders[0]!.childElementCount).toBe(0);
    await expect(loading.querySelector('[data-slot="text-skeleton"], svg, a')).toBeNull();
    await expect(placeIn(loading, placeholders[0]!)).toEqual(
      placeIn(loaded, loaded.querySelector("iframe")!),
    );
  },
};

/** A PDF's placeholder is its frame's whole area too, and the reader fills it. */
export const PdfLoadsInPlace: Story = {
  render: () => <LoadsInPlace path="resources/samples/sample.pdf" />,
  play: async ({ canvas }) => {
    const loading = canvas.getByTestId("loading");
    const loaded = canvas.getByTestId("loaded");
    const placeholders = loading.querySelectorAll('[data-slot="skeleton"]');
    await expect(placeholders).toHaveLength(1);
    await pdfDrawn(loaded);
    await expect(placeIn(loading, placeholders[0]!)).toEqual(
      placeIn(loaded, loaded.querySelector(".nido-pdf")!),
    );
  },
};

/** `path`'s file loading, in an area the window's height. */
function LoadingIn({ path }: { path: string }) {
  const item = demoItem(path);
  return (
    <div data-testid="area" className="h-dvh overflow-hidden">
      <PreviewMode item={null} known={knownFile(path)} title={item.name} />
    </div>
  );
}

/**
 * A PDF's placeholder is an HTML file's: the whole area, empty, with no header; the title is for
 * screen readers only.
 */
export const PdfFillsTheArea: Story = {
  render: () => <LoadingIn path="resources/samples/sample.pdf" />,
  play: async ({ canvas }) => {
    const area = canvas.getByTestId("area");
    const placeholders = area.querySelectorAll('[data-slot="skeleton"]');
    await expect(placeholders).toHaveLength(1);
    await expect(placeholders[0]!.childElementCount).toBe(0);
    await expect(area.querySelector('[data-slot="text-skeleton"], svg, a')).toBeNull();
    const { width, height } = area.getBoundingClientRect();
    await expect(placeIn(area, placeholders[0]!)).toEqual([0, 0, width, height].map(Math.round));
    await expect(canvas.getByRole("heading", { name: "sample.pdf" })).toHaveClass("sr-only");
  },
};

const loadingBar = (canvasElement: HTMLElement) =>
  canvasElement.querySelector<HTMLElement>('[data-slot="loading-bar"]');

/**
 * The loading bar runs along the placeholder's top edge, over it, hidden from screen readers.
 */
async function expectOnTopEdge(found: HTMLElement | null) {
  await expect(found).not.toBeNull();
  const frame = found!.parentElement!.getBoundingClientRect();
  const edge = found!.getBoundingClientRect();
  await expect([edge.top, edge.left, edge.width]).toEqual([frame.top, frame.left, frame.width]);
  await expect(edge.height).toBe(2);
  await expect(found).toHaveAttribute("aria-hidden", "true");
}

/**
 * An HTML file's placeholder shows a loading bar along its top edge. Stories run with reduced
 * motion, so its animation runs once and then it stays still, across the whole edge.
 */
export const HtmlLoadingBar: Story = {
  decorators: [withSealedHtml],
  render: () => <LoadingIn path="resources/samples/sample.html" />,
  play: async ({ canvasElement }) => {
    const found = loadingBar(canvasElement);
    await expectOnTopEdge(found);
    const line = getComputedStyle(found!, "::before");
    await expect(line.animationIterationCount).toBe("1");
    await waitFor(() => expect(line.transform).toBe("none"));
    await expect(line.width).toBe(`${found!.getBoundingClientRect().width}px`);
  },
};

/** A PDF's placeholder shows the same loading bar. */
export const PdfLoadingBar: Story = {
  render: () => <LoadingIn path="resources/samples/sample.pdf" />,
  play: async ({ canvasElement }) => {
    await expectOnTopEdge(loadingBar(canvasElement));
  },
};

/** With motion allowed, the loading bar moves along the edge. */
export const HtmlLoadingBarMoving: Story = {
  ...HtmlLoadingBar,
  tags: ["motion"],
  play: async ({ canvasElement }) => {
    const found = loadingBar(canvasElement);
    await expect(found).not.toBeNull();
    await expect(getComputedStyle(found!, "::before").animationName).toBe("nido-loading-bar");
  },
};

/** `path`'s file, arriving `arriveAfter` ms after it starts loading. */
function ArrivesAfter({ path, arriveAfter }: { path: string; arriveAfter: number }) {
  const [arrived, setArrived] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setArrived(true), arriveAfter);
    return () => clearTimeout(timer);
  }, [arriveAfter]);
  const item = demoItem(path);
  return <PreviewMode item={arrived ? item : null} known={knownFile(path)} title={item.name} />;
}

/** A PDF arriving: the loading bar goes with the placeholder once its first page is drawn. */
export const PdfArrives: Story = {
  render: () => <ArrivesAfter path="resources/samples/sample.pdf" arriveAfter={600} />,
  play: async ({ canvasElement }) => {
    await expect(loadingBar(canvasElement)).not.toBeNull();
    await pdfDrawn(canvasElement);
    await expect(loadingBar(canvasElement)).toBeNull();
    await expect(canvasElement.querySelector(".nido-pdf canvas")).toBeVisible();
  },
};
