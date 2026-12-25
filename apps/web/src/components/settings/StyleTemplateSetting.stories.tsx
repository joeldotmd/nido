import type { SettingsSnapshot, StyleTemplateId } from "@nido/core/settings-contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { applySize } from "@nido/ui/style-templates";
import type { SettingsStreamState } from "@/settings/settings-stream";
import { StyleTemplateSetting } from "./StyleTemplateSetting";
import { withFetch, withSettings } from "../../../.storybook/settings-state";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";

function snapshot(template: StyleTemplateId): SettingsSnapshot {
  return {
    status: "ok",
    revision: "0".repeat(64),
    client: null,
    values: { ...DEFAULT_SETTING_VALUES, "appearance.styleTemplate": template },
    sources: { ...DEFAULT_SETTING_SOURCES, "appearance.styleTemplate": "file" },
    issues: [],
  };
}

const live = (template: StyleTemplateId): SettingsStreamState => ({
  connection: "live",
  snapshot: snapshot(template),
  ready: true,
});

/** The cards' names, in order. */
const NAMES = ["Soft", "Compact", "Clean", "Trim", "Outlined", "Dense", "Sharp"];

/** Fails unless each button in a template's picture ends inside the picture. */
async function expectButtonsInside(canvasElement: HTMLElement, name: string) {
  const shown = picture(canvasElement, name);
  const edge = shown.getBoundingClientRect().right;
  for (const button of shown.querySelectorAll("button")) {
    await expect(button.getBoundingClientRect().right).toBeLessThanOrEqual(edge);
  }
}

/** The picture inside a template's card. */
function picture(canvasElement: HTMLElement, name: string) {
  const card = within(canvasElement).getByRole("radio", { name }).closest("label");
  const shown = card?.querySelector("[data-style-template]");
  if (!(shown instanceof HTMLElement)) throw new Error(`No picture in ${name}'s card.`);
  return shown;
}

const meta = {
  title: "Settings/StyleTemplateSetting",
  tags: ["autodocs"],
  component: StyleTemplateSetting,
  // As wide as the Settings window's page on a desktop.
  render: () => (
    <div className="max-w-160">
      <StyleTemplateSetting />
    </div>
  ),
  parameters: {
    docs: {
      description: {
        component:
          "Settings window → Workspace → Appearance → Style: Style template. One card per template in a radio group, with Core's title and description above it. Each card draws a real button pair and field in its own template (the `data-style-template` attribute on the picture), then the template's Nido name (Core's `SETTING_CHOICES`) and a small line naming the shadcn style it's based on (`STYLE_TEMPLATE_BASED_ON`). Three cards to a row, two when the window is narrow, so each picture is drawn at full size. Choosing saves `appearance.styleTemplate` at once; the app applies it to the whole page when the stream brings it back.",
      },
    },
  },
} satisfies Meta<typeof StyleTemplateSetting>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Light: Story = {
  decorators: [withSettings(live("luma"))],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const group = canvas.getByRole("radiogroup", { name: "Style template" });
    await expect(group).toHaveAccessibleDescription(
      expect.stringContaining("Shape, size, and spacing of Nido's interface."),
    );
    await expect(canvas.getByRole("radio", { name: "Soft" })).toBeChecked();
    await expect(canvas.getByRole("radio", { name: "Soft" })).toHaveAccessibleDescription(
      "Based on shadcn's Luma",
    );
    await expect(canvas.getByRole("radio", { name: "Compact" })).toHaveAccessibleDescription(
      "Based on shadcn's Rhea",
    );
    await expect(canvas.getByRole("radio", { name: "Clean" })).toHaveAccessibleDescription(
      "Based on shadcn's Vega",
    );
    await expect(canvas.getByRole("radio", { name: "Trim" })).toHaveAccessibleDescription(
      "Based on shadcn's Nova",
    );
    await expect(canvas.getByRole("radio", { name: "Outlined" })).toHaveAccessibleDescription(
      "Based on shadcn's Maia",
    );
    await expect(canvas.getByRole("radio", { name: "Dense" })).toHaveAccessibleDescription(
      "Based on shadcn's Mira",
    );
    await expect(canvas.getByRole("radio", { name: "Sharp" })).toHaveAccessibleDescription(
      "Based on shadcn's Lyra",
    );
    // Each picture is drawn in its own template, and is only a picture.
    await expect(picture(canvasElement, "Soft")).toHaveAttribute("data-style-template", "luma");
    await expect(picture(canvasElement, "Compact")).toHaveAttribute("data-style-template", "rhea");
    await expect(picture(canvasElement, "Clean")).toHaveAttribute("data-style-template", "vega");
    await expect(picture(canvasElement, "Trim")).toHaveAttribute("data-style-template", "nova");
    await expect(picture(canvasElement, "Outlined")).toHaveAttribute("data-style-template", "maia");
    await expect(picture(canvasElement, "Dense")).toHaveAttribute("data-style-template", "mira");
    await expect(picture(canvasElement, "Sharp")).toHaveAttribute("data-style-template", "lyra");
    await expect(picture(canvasElement, "Compact")).toHaveAttribute("inert");
    await expect(canvas.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    // Rhea is the compact one: its button is shorter than Luma's.
    const height = (name: string) =>
      picture(canvasElement, name).querySelector("button")?.getBoundingClientRect().height ?? 0;
    await expect(height("Compact")).toBeLessThan(height("Soft"));
    // And Nova is Vega's look, more compact.
    await expect(height("Trim")).toBeLessThan(height("Clean"));
    // And Mira is the densest.
    await expect(height("Dense")).toBeLessThan(height("Trim"));
    // And Lyra's corners are square.
    const corner = (name: string) =>
      getComputedStyle(picture(canvasElement, name).querySelector("button") ?? canvasElement)
        .borderTopLeftRadius;
    await expect(corner("Sharp")).toBe("0px");
    await expect(corner("Dense")).not.toBe("0px");
    // Three cards to a row, and each picture holds its buttons.
    const top = (name: string) => picture(canvasElement, name).getBoundingClientRect().top;
    await expect(top("Clean")).toBe(top("Soft"));
    await expect(top("Trim")).toBeGreaterThan(top("Soft"));
    await expect(top("Outlined")).toBe(top("Trim"));
    await expect(top("Dense")).toBe(top("Trim"));
    await expect(top("Sharp")).toBeGreaterThan(top("Trim"));
    for (const name of NAMES) {
      await expectButtonsInside(canvasElement, name);
    }
  },
};

export const Dark: Story = {
  globals: { theme: "dark" },
  decorators: [withSettings(live("rhea"))],
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("radio", { name: "Compact" })).toBeChecked();
  },
};

/** Vega's card, chosen, in the dark theme. */
export const DarkVega: Story = {
  globals: { theme: "dark" },
  decorators: [withSettings(live("vega"))],
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("radio", { name: "Clean" })).toBeChecked();
  },
};

/** Nova's card, chosen, in the dark theme. */
export const DarkNova: Story = {
  globals: { theme: "dark" },
  decorators: [withSettings(live("nova"))],
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("radio", { name: "Trim" })).toBeChecked();
  },
};

/** Maia's card, chosen, in the dark theme. */
export const DarkMaia: Story = {
  globals: { theme: "dark" },
  decorators: [withSettings(live("maia"))],
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("radio", { name: "Outlined" })).toBeChecked();
  },
};

/** Mira's card, chosen, in the dark theme. */
export const DarkMira: Story = {
  globals: { theme: "dark" },
  decorators: [withSettings(live("mira"))],
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("radio", { name: "Dense" })).toBeChecked();
  },
};

/** Lyra's card, chosen, in the dark theme. */
export const DarkLyra: Story = {
  globals: { theme: "dark" },
  decorators: [withSettings(live("lyra"))],
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("radio", { name: "Sharp" })).toBeChecked();
  },
};

/**
 * At Large, only the chosen card follows Size: Compact's buttons are drawn larger, while the other
 * cards keep their pictures at Normal.
 */
export const Large: Story = {
  globals: { size: "large" },
  decorators: [withSettings(live("rhea"))],
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("radio", { name: "Compact" })).toBeChecked();
    await expect(picture(canvasElement, "Compact")).not.toHaveAttribute("data-size");
    await expect(picture(canvasElement, "Soft")).toHaveAttribute("data-size", "normal");
    const height = (name: string) =>
      picture(canvasElement, name).querySelector("button")?.getBoundingClientRect().height ?? 0;
    const large = { chosen: height("Compact"), other: height("Soft") };
    try {
      applySize("normal");
      await expect(large.chosen).toBeCloseTo(height("Compact") * 1.1, 1);
      await expect(large.other).toBe(height("Soft"));
    } finally {
      applySize("large");
    }
  },
};

/** Two cards to a row on a phone; the third, the fifth and the seventh start a row. */
export const Phone: Story = {
  globals: { viewport: { value: "phone" } },
  decorators: [withSettings(live("luma"))],
  play: async ({ canvasElement }) => {
    const luma = picture(canvasElement, "Soft").getBoundingClientRect();
    const rhea = picture(canvasElement, "Compact").getBoundingClientRect();
    const vega = picture(canvasElement, "Clean").getBoundingClientRect();
    const nova = picture(canvasElement, "Trim").getBoundingClientRect();
    const maia = picture(canvasElement, "Outlined").getBoundingClientRect();
    const mira = picture(canvasElement, "Dense").getBoundingClientRect();
    const lyra = picture(canvasElement, "Sharp").getBoundingClientRect();
    await expect(rhea.top).toBe(luma.top);
    await expect(rhea.left).toBeGreaterThan(luma.right);
    await expect(vega.top).toBeGreaterThan(luma.bottom);
    await expect(vega.left).toBe(luma.left);
    await expect(nova.top).toBe(vega.top);
    await expect(maia.top).toBeGreaterThan(vega.bottom);
    await expect(maia.left).toBe(luma.left);
    await expect(mira.top).toBe(maia.top);
    await expect(mira.left).toBeGreaterThan(maia.right);
    await expect(lyra.top).toBeGreaterThan(maia.bottom);
    await expect(lyra.left).toBe(luma.left);
    for (const name of NAMES) {
      await expectButtonsInside(canvasElement, name);
    }
  },
};

export const ChoosingSaves: Story = {
  decorators: [withSettings(live("luma"))],
  beforeEach: withFetch(async () => new Response("{}", { status: 200 })),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // A click anywhere on the card chooses it.
    await userEvent.click(canvas.getByText("Based on shadcn's Rhea"));
    await expect(globalThis.fetch).toHaveBeenCalledWith("/v1/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: '{"set":{"appearance.styleTemplate":"rhea"},"client":"web"}',
    });
    await expect(canvas.getByRole("radio", { name: "Compact" })).toBeChecked();
  },
};

/** The arrow keys move between the cards, as in any radio group. */
export const ArrowKeys: Story = {
  decorators: [withSettings(live("luma"))],
  beforeEach: withFetch(async () => new Response("{}", { status: 200 })),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.tab();
    await expect(canvas.getByRole("radio", { name: "Soft" })).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    await expect(canvas.getByRole("radio", { name: "Compact" })).toHaveFocus();
    await expect(canvas.getByRole("radio", { name: "Compact" })).toBeChecked();
  },
};

/** No API: the saved default shows, and the cards are disabled with the reason. */
export const Offline: Story = {
  decorators: [withSettings({ connection: "offline", snapshot: null, ready: true })],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("radio", { name: "Soft" })).toBeChecked();
    await expect(canvas.getByRole("radio", { name: "Compact" })).toBeDisabled();
    await expect(
      canvas.getByRole("radiogroup", { name: "Style template" }),
    ).toHaveAccessibleDescription(expect.stringContaining("Unable to connect to the server."));
  },
};
