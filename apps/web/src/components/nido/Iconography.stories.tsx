import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { ActivityBar, Button, UiIcon } from "@nido/ui";
import { ACTIVITY_CONTEXTS } from "./activity-contexts";
import { ItemIcon } from "./ItemIcon";
import { SidebarEntry } from "./SidebarEntry";
import { EditorActions } from "./EditorActions";
import type { ItemMode } from "@nido/core/content-contract";
import {
  ICON_ROLE_IDS,
  ICON_ROLES,
  type IconRoleId,
  type IconRoleSource,
} from "@nido/core/icon-roles";

const roles = ICON_ROLE_IDS;
const namespaces = [
  { prefix: "ui.", title: "UI roles", summary: "Navigation, toolbars, actions and controls." },
  {
    prefix: "nido.",
    title: "Nido content roles",
    summary: "Nido objects. Folders use the filesystem theme first; these are the fallbacks.",
  },
] as const;

const libraryNames = { hugeicons: "Hugeicons", lucide: "Lucide", solar: "Solar" } as const;

function describeDefault(role: IconRoleId) {
  const source: IconRoleSource | IconRoleId = ICON_ROLES[role].default;
  const { hasActiveState } = ICON_ROLES[role];
  if (typeof source === "string") return `→ ${source}`;
  if (source.library !== "solar") return `${libraryNames[source.library]} ${source.name}`;
  const inactive = source.inactive ?? "linear";
  const styles = hasActiveState ? [inactive, source.active ?? "bold"] : [inactive];
  return `Solar ${source.name} (${[...new Set(styles)].map(capitalize).join("/")})`;
}

function capitalize(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function RoleCatalog() {
  return (
    <div className="bg-background min-h-screen space-y-8 p-6 md:p-10">
      <div className="max-w-2xl space-y-2">
        <h1 className="text-ui-title font-semibold">Nido icon roles</h1>
        <p className="text-ui-sm text-muted-foreground">
          Every role in the role registry, with its default artwork. Components render roles through
          UiIcon and never import an icon library. File/folder type and provider-brand artwork is
          documented in Nido / ItemIcon.
        </p>
      </div>
      {namespaces.map(({ prefix, title, summary }) => (
        <section key={prefix} className="space-y-3">
          <div>
            <h2 className="text-ui-heading font-semibold">{title}</h2>
            <p className="text-ui-sm text-muted-foreground">{summary}</p>
          </div>
          <table className="border-divider bg-canvas text-ui-sm rounded-inset w-full max-w-6xl border-separate border-spacing-0 border">
            <thead className="text-ui-xs text-muted-foreground text-left">
              <tr>
                <th className="px-3 py-2 font-medium">Role</th>
                <th className="px-3 py-2 font-medium">Description</th>
                <th className="px-3 py-2 font-medium">Default</th>
                <th className="px-3 py-2 font-medium">Inactive</th>
                <th className="px-3 py-2 font-medium">Active</th>
                <th className="px-3 py-2 font-medium">Beside text</th>
              </tr>
            </thead>
            <tbody>
              {roles
                .filter((role) => role.startsWith(prefix))
                .map((role) => (
                  <tr key={role} className="[&>td]:border-divider [&>td]:border-t">
                    <td className="px-3 py-2">
                      <code>{role}</code>
                    </td>
                    <td className="px-3 py-2">{ICON_ROLES[role].title}</td>
                    <td className="text-muted-foreground px-3 py-2">{describeDefault(role)}</td>
                    <td className="px-3 py-2">
                      <UiIcon icon={role} />
                    </td>
                    <td className="px-3 py-2">
                      {ICON_ROLES[role].hasActiveState ? (
                        <UiIcon icon={role} active />
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <span className="inline-flex items-center gap-1.5">
                        <UiIcon icon={role} size="text" />
                        Label
                      </span>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </section>
      ))}
    </div>
  );
}

const toolbarRoles = [
  { role: "ui.navigation.back", library: "Hugeicons" },
  { role: "ui.action.history", library: "Solar" },
  { role: "ui.representation.contents", library: "Lucide" },
  { role: "ui.action.copy-link", library: "Hugeicons" },
  { role: "ui.action.share", library: "Solar" },
  { role: "ui.navigation.projects", library: "Lucide" },
] as const satisfies ReadonlyArray<{ role: IconRoleId; library: string }>;

function ButtonSizing() {
  return (
    <div className="bg-background space-y-6 p-6">
      <div className="max-w-2xl space-y-1">
        <h2 className="text-ui-heading font-semibold">Icons in buttons</h2>
        <p className="text-ui-sm text-muted-foreground">
          UiIcon's size always wins over Button's own SVG sizing, so every library renders an
          icon-only button at 18px. Icons beside a label use <code>size="text"</code> (1.4em).
        </p>
      </div>
      <div className="flex items-start gap-1">
        {toolbarRoles.map(({ role, library }) => (
          <div key={role} className="flex w-20 flex-col items-center gap-1">
            <Button variant="ghost" size="icon" aria-label={ICON_ROLES[role].title}>
              <UiIcon icon={role} />
            </Button>
            <span className="text-ui-xs text-muted-foreground">{library}</span>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline">
          <UiIcon icon="ui.action.share" size="text" /> Share
        </Button>
        <Button variant="outline">
          <UiIcon icon="ui.action.copy-link" size="text" /> Copy link
        </Button>
        <Button variant="outline">
          <UiIcon icon="ui.navigation.projects" size="text" /> Projects
        </Button>
        <Button variant="outline" size="sm">
          <UiIcon icon="ui.search" size="text" /> Search
        </Button>
      </div>
    </div>
  );
}

const reviewRows = [
  { id: "planning", name: "planning", kind: "container", depth: 0, expandable: true },
  { id: "nido", name: "Nido", kind: "project", depth: 0, expandable: true },
  { id: "research", name: "research", kind: "container", depth: 0, expandable: true },
] as const;

const editorModes = ["page", "preview", "contents", "source"] as const satisfies ItemMode[];

function ReviewTree({ selected }: { selected?: string }) {
  return (
    <div className="bg-sidebar rounded-inset p-2">
      {reviewRows.map((item) => (
        <SidebarEntry
          key={item.id}
          depth={item.depth}
          label={item.name}
          icon={<ItemIcon kind={item.kind} name={item.name} active={item.id === selected} />}
          active={item.id === selected}
          onClick={fn()}
          expand={{ open: false, onOpenChange: fn(), label: `Expand ${item.name}` }}
        />
      ))}
    </div>
  );
}

function LucideActiveReview() {
  return (
    <div className="bg-background space-y-4 p-6">
      <div className="max-w-3xl space-y-1">
        <h2 className="text-ui-heading font-semibold">Lucide active look</h2>
        <p className="text-ui-sm text-muted-foreground">
          Lucide keeps its 2.0 stroke when active, matching the Modern File Icons folders beside it.
          Shown with a Project between plain folders, the Explorer (Lucide) / Pages (Hugeicons)
          activity bar, and the Page / Preview / Contents (Lucide) / Source picker.
        </p>
      </div>
      <div className="flex flex-wrap items-start gap-8">
        <section className="w-[280px] space-y-3">
          <p className="text-ui-xs text-muted-foreground">Unselected</p>
          <ReviewTree />
          <p className="text-ui-xs text-muted-foreground">Project selected</p>
          <ReviewTree selected="nido" />
          <p className="text-ui-xs text-muted-foreground">Explorer active, then Pages active</p>
          <div className="flex gap-3">
            {(["explorer", "pages"] as const).map((current) => (
              <div key={current} className="bg-sidebar rounded-inset inline-flex">
                <ActivityBar contexts={ACTIVITY_CONTEXTS} current={current} onChoose={fn()} />
              </div>
            ))}
          </div>
        </section>
        <section className="space-y-3">
          {editorModes.map((mode) => (
            <div key={mode} className="space-y-1">
              <p className="text-ui-xs text-muted-foreground">{capitalize(mode)} active</p>
              <EditorActions
                mode={mode}
                availableModes={[...editorModes]}
                onModeChange={fn()}
                onShowDetails={fn()}
              />
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}

const meta = {
  title: "Foundations/Iconography",
  component: RoleCatalog,
  tags: ["autodocs"],
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "Every Nido icon role, generated from the role registry. A role names a purpose; its default is Hugeicons, Solar or Lucide artwork, or another role it inherits from (`→`). `UiIcon` renders roles with the mapping's size, stroke and active rules; `ItemIcon` resolves Nido content, filesystem icons and provider branding.",
      },
    },
  },
} satisfies Meta<typeof RoleCatalog>;

export default meta;
type Story = StoryObj<typeof meta>;

export const NidoIcons: Story = {};

export const NidoIconsDark: Story = {
  globals: { theme: "dark" },
  // The theme class lives on the shared <html>, so an inline Docs story would darken the whole page.
  parameters: { docs: { story: { inline: false, height: "800px" } } },
};

export const IconsInButtons: Story = {
  render: () => <ButtonSizing />,
};

export const LucideActiveLook: Story = {
  render: () => <LucideActiveReview />,
};

export const LucideActiveLookDark: Story = {
  globals: { theme: "dark" },
  // The theme class lives on the shared <html>, so an inline Docs story would darken the whole page.
  parameters: { docs: { story: { inline: false, height: "680px" } } },
  render: () => <LucideActiveReview />,
};
