import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { fn } from "storybook/test";
import { ActivityBar, Button, UiIcon } from "@nido/ui";
import { PanelToggle } from "@/components/nido/PanelToggle";
import { ICON_ROLES, type IconRoleId } from "@nido/core/icon-roles";
import { ACTIVITY_CONTEXTS } from "@/components/nido/activity-contexts";
import type { ActivityContext } from "@/components/nido/workspace-types";

const sizes = [12, 16, 18, 20, 24, 32] as const;
const textSizes = [
  { label: "UI extra-small", className: "text-ui-xs", size: "12px" },
  { label: "UI small", className: "text-ui-sm", size: "14px" },
  { label: "UI base", className: "text-ui-base", size: "16px" },
  { label: "UI heading", className: "text-ui-heading", size: "20px" },
] as const;
const activeStateExamples = [
  { role: "ui.projection.pages", library: "Hugeicons", change: "stroke 1.5 → 2.0" },
  { role: "ui.projection.explorer", library: "Lucide", change: "stroke 2.0 in both states" },
  { role: "ui.layout.list", library: "Solar", change: "Linear → Bold" },
  { role: "ui.home", library: "Solar", change: "no active state, so active is ignored" },
] as const satisfies ReadonlyArray<{ role: IconRoleId; library: string; change: string }>;

function UiIconInContext() {
  const [context, setContext] = useState<ActivityContext>("explorer");

  return (
    <div className="bg-canvas border-divider rounded-nested max-w-xl space-y-5 border p-5">
      <div>
        <p className="text-ui-sm mb-2 font-medium">Buttons and toolbar actions</p>
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={fn()}>
            <UiIcon icon="ui.action.favorite" size="text" /> Favorite
          </Button>
          <Button variant="outline" onClick={fn()}>
            <UiIcon icon="ui.action.copy-link" size="text" /> Copy link
          </Button>
          <Button variant="ghost" size="icon" aria-label="Copy link" onClick={fn()}>
            <UiIcon icon="ui.action.copy-link" />
          </Button>
        </div>
      </div>
      <div>
        <p className="text-ui-sm mb-2 font-medium">Workspace navigation controls</p>
        <div className="flex items-center gap-(--bar-gap)">
          <PanelToggle position="left" action="open" onClick={fn()} />
          <Button variant="ghost" size="icon-sm" aria-label="Go back" onClick={fn()}>
            <UiIcon icon="ui.navigation.back" />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label="Go forward" onClick={fn()}>
            <UiIcon icon="ui.navigation.forward" />
          </Button>
        </div>
      </div>
      <div>
        <p className="text-ui-sm mb-2 font-medium">Activity bar</p>
        <div className="bg-sidebar rounded-inset inline-flex">
          <ActivityBar contexts={ACTIVITY_CONTEXTS} current={context} onChoose={setContext} />
        </div>
      </div>
    </div>
  );
}

const meta = {
  title: "Nido/UiIcon",
  component: UiIcon,
  tags: ["autodocs"],
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component: `Renders a Nido **icon role**, passed as \`icon\`: a purpose-named slot such as \`ui.action.share\` or \`nido.project\`. The role registry maps each role to Hugeicons, Solar or Lucide artwork, or to another role it inherits from. Components name roles; they never import an icon library.

- **Default:** \`size="default"\` = \`1.125rem\` (18px at a 16px root).
- **Text-adjacent:** \`size="text"\` = \`1.4em\`, scaled from the surrounding text.
- **Size always wins:** the size is an inline style, so containers such as \`Button\` cannot resize the icon. Numeric \`size\` values are in pixels.
- **Stroke:** Hugeicons 1.5, Solar Linear 1.5, Lucide 2.0.
- **Active/selected:** \`active\` gives Hugeicons a 2.0 stroke and swaps Solar Linear for Bold; Lucide stays at 2.0, matching the folders beside it. Roles without an active state, such as checkmarks, ignore \`active\`.
- **Color:** every library inherits \`currentColor\` from the surrounding text.
- **Accessibility:** these icons are decorative (\`aria-hidden\`). Put the accessible name on an icon-only button or other parent control.
- **Which role?** **Foundations / Iconography** lists every role with its description and default artwork. Filesystem and provider-brand icons belong to \`ItemIcon\`, not \`UiIcon\`.

Use the **Controls** panel to try \`icon\`, \`size\` and \`active\`. Use the global **Light/Dark** toolbar to check both themes.`,
      },
    },
  },
  args: { icon: "ui.home", active: false, size: "default" },
  argTypes: {
    icon: {
      control: "select",
      options: Object.keys(ICON_ROLES),
      description: "Icon role from the role registry.",
    },
    size: {
      control: "select",
      options: ["default", "text", "activity-bar", "top-row", "file", "tree-arrow", ...sizes],
      description:
        "Use `default` for 1.125rem or `text` for 1.4em. The other four names follow Appearance → Icons. A number sets the size in pixels.",
    },
    active: {
      control: "boolean",
      description: "Active/selected appearance, for roles that have one.",
    },
  },
} satisfies Meta<typeof UiIcon>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Sizes: Story = {
  render: ({ icon }) => (
    <div className="bg-canvas rounded-nested flex flex-wrap items-end gap-6 p-6">
      {sizes.map((size) => (
        <div key={size} className="flex min-w-12 flex-col items-center gap-3">
          <UiIcon icon={icon} size={size} />
          <code className="text-ui-xs text-muted-foreground">{size}px</code>
        </div>
      ))}
    </div>
  ),
};

export const TextRelative: Story = {
  render: ({ icon }) => (
    <div className="bg-canvas border-divider rounded-nested w-full max-w-md space-y-5 border p-5">
      <p className="text-ui-sm text-muted-foreground">
        <code>size="text"</code> is 1.4× the parent font size.
      </p>
      {textSizes.map(({ label, className, size }) => (
        <div key={label} className="flex items-center justify-between gap-5">
          <span className={`${className} inline-flex items-center gap-2`}>
            <UiIcon icon={icon} size="text" /> {label}
          </span>
          <code className="text-ui-xs text-muted-foreground">{size} text</code>
        </div>
      ))}
    </div>
  ),
};

export const ActiveStates: Story = {
  render: () => (
    <div className="bg-canvas rounded-nested grid grid-cols-[auto_auto_auto_1fr] items-center gap-x-6 gap-y-4 p-6">
      <span className="text-ui-xs text-muted-foreground">Role</span>
      <span className="text-ui-xs text-muted-foreground">Inactive</span>
      <span className="text-ui-xs text-muted-foreground">Active</span>
      <span className="text-ui-xs text-muted-foreground">Change</span>
      {activeStateExamples.map(({ role, library, change }) => (
        <div key={role} className="contents">
          <div className="text-ui-sm">
            <code className="block">{role}</code>
            <span className="text-ui-xs text-muted-foreground">{library}</span>
          </div>
          <UiIcon icon={role} size={32} />
          <UiIcon icon={role} size={32} active />
          <span className="text-ui-sm text-muted-foreground">{change}</span>
        </div>
      ))}
    </div>
  ),
};

export const InContext: Story = {
  render: () => <UiIconInContext />,
};

export const DarkTheme: Story = {
  globals: { theme: "dark" },
  // The theme class lives on the shared <html>, so an inline Docs story would darken the whole page.
  parameters: { docs: { story: { inline: false, height: "120px" } } },
  render: ({ icon }) => (
    <div className="bg-canvas border-divider rounded-nested flex items-center gap-3 border p-5">
      <UiIcon icon={icon} />
      <span className="text-ui-base">Default icon in the dark theme</span>
    </div>
  ),
};
