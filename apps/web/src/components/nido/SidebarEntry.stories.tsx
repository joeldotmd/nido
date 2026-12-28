import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import { demoItem } from "../../../.storybook/demo-items";
import { UiIcon } from "@nido/ui";
import { ItemIcon } from "./ItemIcon";
import { RenameField } from "./move/RenameField";
import { SidebarEntry } from "./SidebarEntry";
import type { NidoContentKind, ProviderObjectKind } from "./workspace-types";

/** One Explorer row: what it shows, how deep it is and whether it expands. */
type TreeItem = {
  id: string;
  name: string;
  kind: NidoContentKind;
  provider?: ProviderObjectKind;
  depth: number;
  expandable?: boolean;
};

const containerItem: TreeItem = {
  id: "planning",
  name: "planning",
  kind: "container",
  depth: 0,
  expandable: true,
};

/** An Explorer row the way the workspace sidebar draws it, with its own open state. */
function TreeEntry({
  item,
  selected = false,
  initiallyOpen = false,
}: {
  item: TreeItem;
  selected?: boolean;
  initiallyOpen?: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <SidebarEntry
      depth={item.depth}
      label={item.name}
      icon={
        <ItemIcon
          kind={item.kind}
          name={item.name}
          provider={item.provider}
          expanded={open}
          active={selected}
        />
      }
      active={selected}
      expand={
        item.expandable
          ? { open, onOpenChange: setOpen, label: `${item.name} contents` }
          : undefined
      }
    >
      {item.expandable && (
        <TreeEntry
          item={{ id: "roadmap", name: "roadmap.md", kind: "page", depth: item.depth + 1 }}
        />
      )}
    </SidebarEntry>
  );
}

const meta = {
  title: "Nido/SidebarEntry",
  tags: ["autodocs"],
  component: TreeEntry,
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          "One entry in a sidebar, after shadcn's File Tree pattern: a row with a main button and, when the entry expands, an arrow that is a shadcn Collapsible trigger with `aria-expanded`. The arrow always comes first. Explorer rows are indented by depth; navigation entries (the workspace sidebar's Projects, the Settings sidebar's categories and sections) can keep the arrow's space with `arrowSpace` so their labels line up with expandable siblings. Nido uses this instead of the shadcn Sidebar component, which brings its own provider, cookie state, mobile sheet and color variables and would change the sidebars' look. Inspect depth indentation, selected emphasis, active icon strokes and long filename truncation.",
      },
    },
  },
  decorators: [
    (Story) => (
      <div className="bg-sidebar w-[280px] p-2">
        <Story />
      </div>
    ),
  ],
  args: { item: containerItem },
} satisfies Meta<typeof TreeEntry>;

export default meta;
type Story = StoryObj<typeof meta>;

export const CollapsedContainer: Story = {};
export const ExpandedContainer: Story = { args: { initiallyOpen: true } };

export const SelectedPage: Story = {
  args: { item: { id: "roadmap", name: "Roadmap", kind: "page", depth: 1 }, selected: true },
};

export const NestedFile: Story = {
  args: { item: { id: "app", name: "app.ts", kind: "file", depth: 3 } },
};

export const Repository: Story = {
  args: { item: { id: "repo", name: "nido", kind: "repository", depth: 1, expandable: true } },
};

export const LongFilename: Story = {
  args: {
    item: {
      id: "long-file",
      name: "a-very-long-filename-that-needs-to-truncate-cleanly.tsx",
      kind: "file",
      depth: 2,
    },
  },
};

export const InteractiveExpansion: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const arrow = canvas.getByRole("button", { name: "planning contents" });
    await expect(arrow).toHaveAttribute("aria-expanded", "false");
    await expect(canvas.queryByText("roadmap.md")).toBeNull();
    await userEvent.click(arrow);
    await expect(arrow).toHaveAttribute("aria-expanded", "true");
    // The name stays the same; aria-expanded carries the state.
    await expect(arrow).toHaveAccessibleName("planning contents");
    await expect(canvas.getByText("roadmap.md")).toBeVisible();
    arrow.focus();
    await userEvent.keyboard("{Enter}");
    await expect(arrow).toHaveAttribute("aria-expanded", "false");
    await userEvent.keyboard(" ");
    await expect(arrow).toHaveAttribute("aria-expanded", "true");
  },
};

function NavigationExample() {
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-0.5">
      <SidebarEntry label="General" active aria-current="page" arrowSpace />
      <SidebarEntry
        label="Appearance"
        expand={{ open, onOpenChange: setOpen, label: "Appearance sections" }}
      >
        <ul className="pt-0.5 pl-8">
          <li>
            <SidebarEntry
              label="Theme"
              rowClassName="min-h-8"
              className="text-ui-sm min-h-8 font-normal"
            />
          </li>
        </ul>
      </SidebarEntry>
    </div>
  );
}

export const NavigationEntries: Story = {
  render: () => <NavigationExample />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "General" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    const arrow = canvas.getByRole("button", { name: "Appearance sections" });
    const category = canvas.getByRole("button", { name: "Appearance" });
    // The arrow comes before the label.
    await expect(arrow.nextElementSibling).toBe(category);
    await expect(arrow).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(arrow);
    await expect(arrow).toHaveAttribute("aria-expanded", "true");
    const section = canvas.getByRole("button", { name: "Theme" });
    await expect(section).toBeVisible();
    // General, Appearance and its Theme section start their labels at the same place.
    const labelLeft = (name: string) =>
      canvas.getByText(name, { selector: "span" }).getBoundingClientRect().left;
    await expect(labelLeft("General")).toBe(labelLeft("Appearance"));
    await expect(labelLeft("Theme")).toBe(labelLeft("Appearance"));
  },
};

function IconNavigationExample() {
  const [open, setOpen] = useState(false);
  return (
    <div className="w-52 space-y-0.5">
      <SidebarEntry label="General" leadingIcon={<UiIcon icon="ui.settings.general" />} />
      <SidebarEntry
        label="Appearance"
        leadingIcon={<UiIcon icon="ui.settings.appearance" />}
        expand={{ open, onOpenChange: setOpen, label: "Appearance sections" }}
      >
        <ul className="pt-0.5 pl-8">
          <li>
            <SidebarEntry
              label="Theme"
              rowClassName="min-h-8"
              className="text-ui-sm min-h-8 font-normal"
            />
          </li>
        </ul>
      </SidebarEntry>
    </div>
  );
}

/**
 * Navigation entries with an icon in the arrow's place. On an entry that expands, the icon turns
 * into the arrow while the row is hovered or the arrow has keyboard focus. Section entries have no
 * icon.
 */
export const IconsBecomeArrows: Story = {
  render: () => <IconNavigationExample />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const arrow = canvas.getByRole("button", { name: "Appearance sections" });
    const [icon, chevron] = Array.from(arrow.children);
    // At rest the icon shows. Real pointer hover and keyboard focus swap in the arrow through CSS,
    // which synthetic test events don't trigger, so check those in a browser.
    await expect(icon).toBeVisible();
    await expect(chevron).not.toBeVisible();
    await userEvent.click(arrow);
    await expect(arrow).toHaveAttribute("aria-expanded", "true");
    const labelLeft = (name: string) =>
      canvas.getByText(name, { selector: "span" }).getBoundingClientRect().left;
    await expect(labelLeft("General")).toBe(labelLeft("Appearance"));
    await expect(labelLeft("Theme")).toBe(labelLeft("Appearance"));
  },
};

const selectGeneral = fn();

/**
 * The whole row is one pointer target: the pointer cursor and a click cover a non-expandable
 * entry's icon and padding as well as its label.
 */
export const WholeRowIsTheTarget: Story = {
  render: () => (
    <div className="w-52">
      <SidebarEntry
        label="General"
        leadingIcon={<UiIcon icon="ui.settings.general" />}
        onClick={selectGeneral}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const button = canvas.getByRole("button", { name: "General" });
    const icon = button.previousElementSibling;
    const row = button.parentElement;
    if (!(icon instanceof HTMLElement) || !(row instanceof HTMLElement)) {
      throw new Error("Unable to find the entry's icon and row");
    }
    await expect(getComputedStyle(icon).cursor).toBe("pointer");
    await expect(getComputedStyle(row).cursor).toBe("pointer");
    await expect(getComputedStyle(button).cursor).toBe("pointer");
    selectGeneral.mockClear();
    await userEvent.click(icon);
    await expect(selectGeneral).toHaveBeenCalledTimes(1);
    await userEvent.click(button);
    await expect(selectGeneral).toHaveBeenCalledTimes(2);
  },
};

const notes = demoItem("resources/samples/notes.txt");

const rename = fn();
const openRenamed = fn();

/** The next row shows where the name normally sits and where a rename error appears. */
function RenamingEntries({ error = null }: { error?: string | null }) {
  const field = (
    <RenameField
      renaming={{ item: notes, error, busy: false, onRename: rename, onCancel: fn(), onEdit: fn() }}
    />
  );
  const icon = <ItemIcon kind="file" name={notes.name} />;
  return (
    <div className="space-y-6 pb-24">
      <div>
        <SidebarEntry
          depth={1}
          label={notes.name}
          icon={icon}
          field={field}
          onClick={openRenamed}
        />
        <SidebarEntry
          depth={1}
          label="roadmap.md"
          icon={<ItemIcon kind="page" name="roadmap.md" />}
        />
      </div>
      <div>
        <SidebarEntry label={notes.name} leadingIcon={icon} field={field} />
        <SidebarEntry label="roadmap.md" leadingIcon={<ItemIcon kind="page" name="roadmap.md" />} />
      </div>
    </div>
  );
}

const dark = { globals: { theme: "dark" } };

/**
 * In Explorer and Pages, Rename replaces the button with the selected name in the same position.
 * The whole row gets the field fill and the stronger edge.
 */
export const Renaming: Story = {
  render: () => <RenamingEntries />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getAllByRole("textbox", { name: "Name" })).toHaveLength(2);
    await expect(canvas.queryByRole("button", { name: notes.name })).toBeNull();
    for (const field of canvas.getAllByRole("textbox", { name: "Name" })) {
      await expect(field.closest(".nido-focus-row")).toBeNull();
      await expect(getComputedStyle(field.closest(".nido-rename-row")!).outlineStyle).toBe("solid");
    }
    // Compare each field with the name in the next row, relative to its own row.
    const place = (part: Element) => {
      const box = part.getBoundingClientRect();
      const row = part.closest("[data-nido-part=sidebar-row]")!.getBoundingClientRect();
      return [box.left - row.left, box.height, box.top - row.top].map(Math.round);
    };
    const names = canvas.getAllByText("roadmap.md");
    for (const [index, field] of canvas.getAllByRole("textbox", { name: "Name" }).entries()) {
      await expect(place(field)).toEqual(place(names[index]!));
    }
    // Click the row itself to simulate a click on the padding.
    const [first] = canvas.getAllByRole("textbox", { name: "Name" });
    await userEvent.click(first!);
    rename.mockClear();
    openRenamed.mockClear();
    await userEvent.click(first!.closest(".nido-rename-row")!);
    await expect(first).toHaveFocus();
    await expect(rename).not.toHaveBeenCalled();
    await expect(openRenamed).not.toHaveBeenCalled();
    // Clicking the next row should still submit the name.
    await userEvent.click(names[0]!);
    await expect(rename).toHaveBeenCalledTimes(1);
  },
};

export const RenamingDark: Story = { ...Renaming, ...dark };

/** The error appears below the name and overlaps the next row. */
export const RenameRefused: Story = {
  render: () => (
    <RenamingEntries error="A file or folder named `roadmap.md` already exists at this location. Choose a different name." />
  ),
  play: async ({ canvasElement }) => {
    const [alert] = within(canvasElement).getAllByRole("alert");
    await expect(alert).toBeVisible();
  },
};

export const RenameRefusedDark: Story = { ...RenameRefused, ...dark };
