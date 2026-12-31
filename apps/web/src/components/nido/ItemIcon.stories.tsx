import type { Meta, StoryObj } from "@storybook/react-vite";
import { ItemIcon } from "./ItemIcon";
import { fileIconSamples, folderIconSamples } from "./item-icon-samples";
import type { NidoContentKind, ProviderObjectKind } from "./workspace-types";

const semanticKinds: Array<[NidoContentKind, string]> = [
  ["page", "Page"],
  ["project", "Project"],
  ["container", "folder"],
  ["reference", "Reference"],
  ["repository", "Repository"],
];

const providerSamples: Array<[ProviderObjectKind, string]> = [
  ["google-docs", "Google Docs"],
  ["google-sheets", "Google Sheets"],
  ["google-slides", "Google Slides"],
  ["google-drive", "Google Drive"],
  ["github", "GitHub"],
  ["dropbox", "Dropbox"],
];

function IconSamples({ children }: { children: React.ReactNode }) {
  return <div className="bg-canvas flex max-w-4xl flex-wrap gap-2 p-6">{children}</div>;
}

function IconSample({ children, label }: { children: React.ReactNode; label: string }) {
  return (
    <div className="bg-subtle text-ui-sm rounded-inset flex items-center gap-2 px-3 py-2">
      {children}
      <span>{label}</span>
    </div>
  );
}

const meta = {
  title: "Nido/ItemIcon",
  tags: ["autodocs"],
  component: ItemIcon,
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          "One resolver for Nido semantic objects, Modern File Icons filesystem files/folders and provider-native brands. Canonical page identity overrides file extension; local office files are distinct from connected-provider items. Filesystem artwork follows the selected Nido light/dark theme and draws its bleed past the logical icon box without changing layout.",
      },
    },
  },
  args: { kind: "page", name: "Roadmap" },
  argTypes: {
    kind: {
      control: "select",
      options: ["page", "project", "container", "file", "reference", "repository"],
    },
    provider: {
      control: "select",
      options: [
        undefined,
        "google-docs",
        "google-sheets",
        "google-slides",
        "google-drive",
        "github",
        "dropbox",
      ],
      description: "Provider identity overrides local filesystem artwork.",
    },
    size: { control: "select", options: ["default", "text", 12, 16, 18, 20, 24, 32] },
    active: { control: "boolean" },
    expanded: { control: "boolean", description: "Uses an expanded folder icon when available." },
  },
} satisfies Meta<typeof ItemIcon>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const UnknownFileFallback: Story = {
  args: { kind: "file", name: "unrecognized.fileextension" },
};

export const SemanticKinds: Story = {
  render: () => (
    <IconSamples>
      {semanticKinds.map(([kind, label]) => (
        <IconSample key={kind} label={label}>
          <ItemIcon kind={kind} name={label} />
        </IconSample>
      ))}
    </IconSamples>
  ),
};

export const FilesystemFiles: Story = {
  render: () => (
    <IconSamples>
      {fileIconSamples.map((name) => (
        <IconSample key={name} label={name}>
          <ItemIcon kind="file" name={name} />
        </IconSample>
      ))}
    </IconSamples>
  ),
};

export const FolderMappings: Story = {
  render: () => (
    <IconSamples>
      {folderIconSamples.flatMap((name) => [
        <IconSample key={`${name}-closed`} label={`${name} (closed)`}>
          <ItemIcon kind="container" name={name} />
        </IconSample>,
        <IconSample key={`${name}-open`} label={`${name} (open)`}>
          <ItemIcon kind="container" name={name} expanded />
        </IconSample>,
      ])}
    </IconSamples>
  ),
};

export const ProviderBrands: Story = {
  render: () => (
    <IconSamples>
      {providerSamples.map(([provider, label]) => (
        <IconSample key={provider} label={label}>
          <ItemIcon kind="file" provider={provider} />
        </IconSample>
      ))}
    </IconSamples>
  ),
};

/** Files with mode-specific artwork; switch the toolbar theme to compare light and dark. */
export const LightDarkVariants: Story = {
  render: () => (
    <IconSamples>
      {["main.ada", "main.c", "main.cpp", "Program.cs", "core.lisp"].map((name) => (
        <IconSample key={name} label={name}>
          <ItemIcon kind="file" name={name} />
        </IconSample>
      ))}
    </IconSamples>
  ),
};

/** Root, path-qualified and unrecognized folders, closed and expanded. */
export const FolderStates: Story = {
  render: () => (
    <IconSamples>
      {[
        { label: "workspace (root)", name: "workspace", options: { root: true } },
        {
          label: ".github/workflows",
          name: "workflows",
          options: { relativePath: ".github/workflows" },
        },
        { label: "unrecognized", name: "unrecognized", options: {} },
      ].flatMap(({ label, name, options }) => [
        <IconSample key={`${label}-closed`} label={`${label} (closed)`}>
          <ItemIcon kind="container" name={name} filesystemOptions={options} />
        </IconSample>,
        <IconSample key={`${label}-open`} label={`${label} (open)`}>
          <ItemIcon kind="container" name={name} filesystemOptions={options} expanded />
        </IconSample>,
      ])}
    </IconSamples>
  ),
};

/**
 * The dashed outline marks each icon's layout box. Bleed artwork extends past it, and fixed-size
 * artwork (`stencil.config.ts`) stays 24px at the box's top left at every size.
 */
export const BleedAndFixedSize: Story = {
  render: () => (
    <IconSamples>
      {([18, 24, 96] as const).flatMap((size) =>
        ["app.ts", "stencil.config.ts"].map((name) => (
          <IconSample key={`${name}-${size}`} label={`${name} ${size}px`}>
            <span className="outline-divider inline-flex outline-1 outline-dashed">
              <ItemIcon kind="file" name={name} size={size} />
            </span>
          </IconSample>
        )),
      )}
    </IconSamples>
  ),
};

export const ActiveAndSizing: Story = {
  render: () => (
    <IconSamples>
      <IconSample label="Inactive page">
        <ItemIcon kind="page" name="Roadmap" />
      </IconSample>
      <IconSample label="Active page">
        <ItemIcon kind="page" name="Roadmap" active />
      </IconSample>
      <IconSample label="Collection, table first">
        <ItemIcon kind="page" name="Tasks" layout="table" />
      </IconSample>
      <IconSample label="Collection, board first">
        <ItemIcon kind="page" name="Tasks" layout="board" />
      </IconSample>
      <IconSample label="Collection, list first">
        <ItemIcon kind="page" name="Tasks" layout="list" />
      </IconSample>
      <IconSample label="Collection, calendar first">
        <ItemIcon kind="page" name="Tasks" layout="calendar" />
      </IconSample>
      <IconSample label="Collection, timeline first">
        <ItemIcon kind="page" name="Tasks" layout="timeline" />
      </IconSample>
      <IconSample label="Large TypeScript">
        <ItemIcon kind="file" name="app.ts" size={32} />
      </IconSample>
    </IconSamples>
  ),
};
