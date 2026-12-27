import { expect, within } from "storybook/test";
import type { Meta, StoryObj } from "@storybook/react-vite";
import type { CSSProperties } from "react";
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input } from "@nido/ui";

const semanticColors = [
  {
    name: "Canvas",
    token: "--canvas",
    utility: "bg-canvas",
    className: "bg-canvas",
    usage: "Primary content/viewer surface: Page, Contents, Preview, and Source canvas.",
  },
  {
    name: "Chrome",
    token: "--chrome",
    utility: "bg-chrome",
    className: "bg-chrome",
    usage: "Application chrome such as the tab/navigation bar and surrounding shell controls.",
  },
  {
    name: "Sidebar",
    token: "--sidebar",
    utility: "bg-sidebar",
    className: "bg-sidebar",
    usage: "Persistent workspace sidebar background.",
  },
  {
    name: "Subtle",
    token: "--subtle",
    utility: "bg-subtle",
    className: "bg-subtle",
    usage: "Quiet secondary surfaces and low-emphasis grouped UI.",
  },
  {
    name: "Selection",
    token: "--selection",
    utility: "bg-selection",
    className: "bg-selection",
    usage: "Selected or active rows/items where persistent selection must be visible.",
  },
  {
    name: "Accent",
    token: "--accent",
    utility: "bg-accent",
    className: "bg-accent",
    usage: "Interactive emphasis such as hover/focus menu items and temporary control states.",
  },
  {
    name: "Muted",
    token: "--muted",
    utility: "bg-muted",
    className: "bg-muted",
    usage: "Generic shadcn muted surface used by primitives and subdued states.",
  },
  {
    name: "Primary",
    token: "--primary",
    utility: "bg-primary",
    className: "bg-primary",
    usage:
      "Nido Blue-Indigo: #365BD8 light / #4867DB dark. Used selectively for high-emphasis actions.",
  },
  {
    name: "Secondary",
    token: "--secondary",
    utility: "bg-secondary",
    className: "bg-secondary",
    usage: "Secondary primitive actions and supporting controls.",
  },
  {
    name: "Destructive",
    token: "--destructive",
    utility: "bg-destructive",
    className: "bg-destructive",
    usage: "Destructive/dangerous actions and error emphasis.",
  },
] as const;

const statusColors = [
  { name: "Success", bg: "bg-status-success", fg: "text-status-success-foreground" },
  { name: "Warning", bg: "bg-status-warning", fg: "text-status-warning-foreground" },
  { name: "Error", bg: "bg-status-error", fg: "text-status-error-foreground" },
  { name: "Information", bg: "bg-status-info", fg: "text-status-info-foreground" },
] as const;

const choiceColors = [
  { name: "Gray", className: "bg-tint-gray text-tint-gray-foreground" },
  { name: "Brown", className: "bg-tint-brown text-tint-brown-foreground" },
  { name: "Orange", className: "bg-tint-orange text-tint-orange-foreground" },
  { name: "Yellow", className: "bg-tint-yellow text-tint-yellow-foreground" },
  { name: "Green", className: "bg-tint-green text-tint-green-foreground" },
  { name: "Blue", className: "bg-tint-blue text-tint-blue-foreground" },
  { name: "Purple", className: "bg-tint-purple text-tint-purple-foreground" },
  { name: "Pink", className: "bg-tint-pink text-tint-pink-foreground" },
  { name: "Red", className: "bg-tint-red text-tint-red-foreground" },
];

const shapeRoles = [
  {
    label: "Buttons / inputs",
    token: "--shape-control",
    utility: "rounded-control",
    value: "Full pill",
  },
  { label: "Opened tabs", token: "--shape-tab", utility: "rounded-tab", value: "Full pill" },
  {
    label: "Square icon buttons",
    token: "--shape-icon-button",
    utility: "rounded-icon-button",
    value: "Circle",
  },
  { label: "Viewer", token: "--shape-viewer", utility: "rounded-viewer", value: "26px" },
  {
    label: "Cards / popovers",
    token: "--shape-surface",
    utility: "rounded-surface",
    value: "28px",
  },
  { label: "Nested panels", token: "--shape-nested", utility: "rounded-nested", value: "21px" },
] as const;

const roundnessPresets = [
  {
    label: "A — Crisp",
    values: ["5px", "5px", "5px", "5px", "7px", "4px"],
    description: "Sharp reference stop for future Roundness setting.",
  },
  {
    label: "B — Balanced",
    values: ["9px", "9px", "9px", "10px", "12px", "7px"],
    description: "Intermediate reference stop for future Roundness setting.",
  },
  {
    label: "C — Soft (former default)",
    values: ["13px", "13px", "13px", "16px", "18px", "12px"],
    description: "Previous Nido default; retained as a future reference stop.",
  },
  {
    label: "Hybrid Soft (default)",
    values: ["9999px", "9999px", "50%", "26px", "28px", "21px"],
    description:
      "Approved default: pill controls and opened tabs, circle icon buttons, very soft surfaces.",
  },
] as const;

const typography = [
  {
    label: "Page title",
    token: "--type-page-title",
    utility: "text-page-title",
    rem: "2.5rem",
    px: "40px",
    className: "nido-page-title",
  },
  {
    label: "Content H1",
    token: "--type-content-h1",
    utility: "text-content-h1",
    rem: "2rem",
    px: "32px",
    className:
      "text-content-h1 font-semibold leading-[var(--type-heading-large-line)] tracking-[-0.02em]",
  },
  {
    label: "Content H2",
    token: "--type-content-h2",
    utility: "text-content-h2",
    rem: "1.5rem",
    px: "24px",
    className:
      "text-content-h2 font-semibold leading-[var(--type-heading-large-line)] tracking-[-0.02em]",
  },
  {
    label: "Content H3",
    token: "--type-content-h3",
    utility: "text-content-h3",
    rem: "1.25rem",
    px: "20px",
    className:
      "text-content-h3 font-semibold leading-[var(--type-heading-small-line)] tracking-[-0.01em]",
  },
  {
    label: "Content H4",
    token: "--type-content-h4",
    utility: "text-content-h4",
    rem: "1.125rem",
    px: "18px",
    className:
      "text-content-h4 font-semibold leading-[var(--type-heading-small-line)] tracking-[-0.01em]",
  },
  {
    label: "Content H5",
    token: "--type-content-h5",
    utility: "text-content-h5",
    rem: "1.0625rem",
    px: "17px",
    className: "text-content-h5 font-semibold leading-[var(--type-heading-minor-line)]",
  },
  {
    label: "Content H6",
    token: "--type-content-h6",
    utility: "text-content-h6",
    rem: "1rem",
    px: "16px",
    className: "text-content-h6 font-semibold leading-[var(--type-heading-minor-line)]",
  },
  {
    label: "Content body",
    token: "--type-content-body",
    utility: "text-content-body",
    rem: "1rem",
    px: "16px",
    className: "text-content-body leading-[var(--type-content-line)]",
  },
  {
    label: "UI title",
    token: "--type-ui-title",
    utility: "text-ui-title",
    rem: "1.5rem",
    px: "24px",
    className: "text-ui-title font-semibold",
  },
  {
    label: "UI heading",
    token: "--type-ui-heading",
    utility: "text-ui-heading",
    rem: "1.25rem",
    px: "20px",
    className: "text-ui-heading font-semibold",
  },
  {
    label: "UI base",
    token: "--type-ui-base",
    utility: "text-ui-base",
    rem: "1rem",
    px: "16px",
    className: "text-ui-base",
  },
  {
    label: "UI small",
    token: "--type-ui-sm",
    utility: "text-ui-sm",
    rem: "0.875rem",
    px: "14px",
    className: "text-ui-sm",
  },
  {
    label: "UI extra-small",
    token: "--type-ui-xs",
    utility: "text-ui-xs",
    rem: "0.75rem",
    px: "12px",
    className: "text-ui-xs",
  },
  {
    label: "UI tooltip",
    token: "--type-ui-tooltip",
    utility: "text-ui-tooltip",
    rem: "0.6875rem",
    px: "11px",
    className: "text-ui-tooltip",
  },
  {
    label: "Editor base",
    token: "--type-editor-base",
    utility: "text-editor-base",
    rem: "0.875rem",
    px: "14px",
    className: "text-editor-base font-mono",
  },
] as const;

function DesignFoundations() {
  return null;
}

/** The temporary radius values as CSS variables; React's `CSSProperties` has no custom properties. */
function shapeVariables(values: readonly string[]): CSSProperties {
  const variables: Record<`--shape-${string}`, string | undefined> = {
    "--shape-control": values[0],
    "--shape-tab": values[1],
    "--shape-icon-button": values[2],
    "--shape-viewer": values[3],
    "--shape-surface": values[4],
    "--shape-nested": values[5],
  };
  return variables;
}

const meta = {
  title: "Foundations/Design System",
  tags: ["autodocs"],
  component: DesignFoundations,
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "Reference for semantic Nido colors, typography and shape/radius tokens. These are production Tailwind theme variables, not per-story duplicate colors. Theme values can change without renaming their semantic purpose; rem/px typography conversions assume a 16px root size.",
      },
    },
  },
} satisfies Meta<typeof DesignFoundations>;

export default meta;
type Story = StoryObj<typeof meta>;

export const SemanticColors: Story = {
  render: () => (
    <div className="bg-background min-h-screen p-8">
      <div className="mb-6 max-w-3xl">
        <h1 className="text-ui-title font-semibold">Semantic colors</h1>
        <p className="text-ui-sm text-muted-foreground mt-2">
          These names describe intent, not a fixed pigment. Themes can remap the underlying color
          while components continue using the same semantic token.
        </p>
      </div>
      <div className="grid max-w-6xl grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {semanticColors.map(({ name, token, utility, className, usage }) => (
          <div
            key={name}
            className="border-divider bg-canvas rounded-nested overflow-hidden border"
          >
            <div className={`${className} h-20`} />
            <div className="space-y-2 px-4 py-3">
              <div className="flex items-baseline justify-between gap-4">
                <strong className="text-ui-base">{name}</strong>
                <code className="text-ui-xs text-muted-foreground">{utility}</code>
              </div>
              <code className="text-ui-xs text-muted-foreground block">{token}</code>
              <p className="text-ui-sm text-muted-foreground leading-5">{usage}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  ),
};

export const Typography: Story = {
  render: () => (
    <div className="bg-background min-h-screen p-8">
      <div className="mb-6 max-w-3xl">
        <h1 className="text-ui-title font-semibold">Typography scale</h1>
        <p className="text-ui-sm text-muted-foreground mt-2">
          Manrope is the default UI and page font; IBM Plex Mono is the editor font. Switch each
          independently using the Storybook font toolbars. Pixel equivalents assume a 16px root size
          and the default 1.00× text scale.
        </p>
      </div>
      <div className="border-divider bg-canvas max-w-6xl overflow-hidden rounded-[25px] border">
        {typography.map(({ label, token, utility, rem, px, className }) => (
          <div
            key={token}
            className="border-divider grid gap-4 border-b px-5 py-5 last:border-b-0 lg:grid-cols-[minmax(0,1fr)_300px] lg:items-center"
          >
            <div className={className}>{label}</div>
            <dl className="text-ui-sm grid grid-cols-[84px_1fr] gap-x-3 gap-y-1">
              <dt className="text-muted-foreground">Size</dt>
              <dd className="font-mono">
                {rem} / {px}
              </dd>
              <dt className="text-muted-foreground">Utility</dt>
              <dd className="font-mono">{utility}</dd>
              <dt className="text-muted-foreground">Token</dt>
              <dd className="font-mono">{token}</dd>
            </dl>
          </div>
        ))}
      </div>
    </div>
  ),
};

export const ShapeRadiusAndRoundness: Story = {
  render: () => (
    <div className="bg-background min-h-screen p-8">
      <div className="mb-6 max-w-3xl">
        <h1 className="text-ui-title font-semibold">Shape, radius, and roundness</h1>
        <p className="text-ui-sm text-muted-foreground mt-2">
          Hybrid Soft is the built-in default. Pill controls and opened tabs, circular square icon
          buttons, and softer structural surfaces remain separate roles. A future Roundness
          preference can transition between A / B / C / Hybrid without changing elevation.
        </p>
      </div>

      <section className="mb-10 max-w-6xl">
        <h2 className="text-ui-heading mb-4 font-semibold">Semantic radius tokens</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {shapeRoles.map(({ label, token, utility, value }) => (
            <div key={token} className="border-divider bg-canvas rounded-surface border p-4">
              <div className={`${utility} bg-subtle border-divider mb-4 h-24 border`} />
              <strong className="text-ui-base block">{label}</strong>
              <code className="text-ui-xs text-muted-foreground mt-2 block">{utility}</code>
              <code className="text-ui-xs text-muted-foreground mt-1 block">{token}</code>
              <p className="text-ui-xs text-muted-foreground mt-2">Hybrid Soft: {value}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="max-w-6xl">
        <div className="mb-4">
          <h2 className="text-ui-heading font-semibold">Roundness presets</h2>
          <p className="text-ui-sm text-muted-foreground mt-1">
            The same production primitives use role-specific temporary radius values. This is a
            visual comparison, not yet a persisted Appearance setting.
          </p>
        </div>
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">
          {roundnessPresets.map(({ label, values, description }) => (
            <div
              key={label}
              style={shapeVariables(values)}
              className="border-divider bg-canvas rounded-surface border p-5"
            >
              <div className="mb-5 flex items-baseline justify-between gap-4">
                <div>
                  <h3 className="text-ui-base font-semibold">{label}</h3>
                  <p className="text-ui-sm text-muted-foreground mt-1">{description}</p>
                </div>
                <code className="text-ui-xs text-muted-foreground">{values[0]}</code>
              </div>

              <div className="space-y-4">
                <div className="flex flex-wrap gap-2">
                  <Button size="sm">Primary</Button>
                  <Button size="sm" variant="outline">
                    Outline
                  </Button>
                  <Button size="icon-sm" aria-label="Icon-only roundness example">
                    <span aria-hidden="true">+</span>
                  </Button>
                </div>
                <div className="bg-subtle rounded-tab text-ui-sm px-3 py-2 text-center">
                  Opened-tab geometry
                </div>
                <Input defaultValue="Workspace name" aria-label="Roundness input specimen" />
                <Card>
                  <CardHeader>
                    <CardTitle>Workspace settings</CardTitle>
                    <CardDescription>Representative rounded surface.</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="bg-subtle text-ui-sm rounded-nested px-3 py-2">
                      Nested semantic surface
                    </div>
                    <div className="bg-selection text-ui-sm rounded-navigation mt-2 px-3 py-2">
                      Navigation selection (independent, non-pill)
                    </div>
                  </CardContent>
                </Card>
              </div>
            </div>
          ))}
        </div>
      </section>
      <section className="mt-10 max-w-6xl">
        <h2 className="text-ui-heading mb-4 font-semibold">B — Restrained elevation</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="bg-canvas border-divider rounded-viewer border p-5">
            Page / workspace panel: border only
          </div>
          <div className="bg-card border-divider rounded-surface shadow-nido-card border p-5">
            Raised card: subtle shadow
          </div>
          <div className="bg-popover border-divider rounded-surface shadow-nido-floating border p-5">
            Floating menu/popover: distinct elevation
          </div>
        </div>
      </section>
    </div>
  ),
};

export const StatusFeedback: Story = {
  render: () => (
    <div className="bg-background min-h-screen p-8">
      <h1 className="text-ui-title mb-2 font-semibold">Subtle status feedback</h1>
      <p className="text-ui-sm text-muted-foreground mb-6">
        These backgrounds and foregrounds are distinct from destructive action colors.
      </p>
      <div className="flex flex-wrap gap-4">
        {statusColors.map(({ name, bg, fg }) => (
          <span key={name} className={`${bg} ${fg} rounded-control px-4 py-2 font-medium`}>
            {name}
          </span>
        ))}
      </div>
    </div>
  ),
};

export const ChoiceColors: Story = {
  render: () => (
    <div className="bg-canvas min-h-screen p-8">
      <h1 className="text-ui-title mb-2 font-semibold">Choice colors</h1>
      <p className="text-ui-sm text-muted-foreground mb-6">
        The nine colors a user can give a tag, a status or another choice. Each is a fill and its
        text color, such as <code>bg-tint-blue text-tint-blue-foreground</code>.
      </p>
      <div className="flex flex-wrap gap-4">
        {choiceColors.map(({ name, className }) => (
          <span key={name} className={`${className} text-ui-sm rounded-full px-3 py-1`}>
            {name}
          </span>
        ))}
      </div>
    </div>
  ),
};

export const DarkChoiceColors: Story = {
  ...ChoiceColors,
  globals: { theme: "dark" },
  // Its own frame in Docs, as for the dark action states below.
  parameters: { docs: { story: { inline: false, height: "320px" } } },
};

export const BrandActionStates: Story = {
  render: () => (
    <div className="bg-background min-h-screen p-8">
      <h1 className="text-ui-title mb-2 font-semibold">Approved action states</h1>
      <p className="text-ui-sm text-muted-foreground mb-6">
        Primary and destructive have explicit hover and pressed tokens. Keyboard focus uses the
        separate ring; pointer hover adds no glow.
      </p>
      <div className="grid max-w-3xl grid-cols-2 gap-4 sm:grid-cols-3">
        {(
          [
            ["Primary", "bg-primary text-primary-foreground"],
            ["Hover", "bg-primary-hover text-primary-foreground"],
            ["Pressed", "bg-primary-pressed text-primary-foreground"],
            ["Destructive", "bg-destructive text-destructive-foreground"],
            ["Hover", "bg-destructive-hover text-destructive-foreground"],
            ["Pressed", "bg-destructive-pressed text-destructive-foreground"],
          ] as const
        ).map(([name, className], i) => (
          <div key={i} className={`${className} rounded-control px-4 py-3 text-center font-medium`}>
            {name}
          </div>
        ))}
        <Button className="col-span-2 w-fit">Tab to inspect keyboard focus</Button>
      </div>
      <h2 className="text-ui-heading mt-8 mb-2 font-semibold">Error text</h2>
      <p className="text-ui-sm text-muted-foreground mb-4">
        Error words, such as a field's error or a failed save, use{" "}
        <code>text-destructive-text</code>: the destructive red in light, a lighter red in dark, so
        they keep 4.5:1 on every surface.
      </p>
      <div className="flex flex-wrap gap-4">
        {(["bg-background", "bg-card", "bg-sidebar", "bg-accent"] as const).map((surface) => (
          <span key={surface} className={`${surface} rounded-control px-4 py-2`}>
            <span className="text-destructive-text text-ui-sm">Unable to save</span>
          </span>
        ))}
      </div>
    </div>
  ),
};

export const DarkBrandActionStates: Story = {
  ...BrandActionStates,
  globals: { theme: "dark" },
  // The theme class lives on the shared <html>, so an inline Docs story would darken the whole page.
  parameters: { docs: { story: { inline: false, height: "640px" } } },
};

export const TypographyInContext: Story = {
  render: () => (
    <div className="bg-canvas min-h-screen p-6 md:p-10">
      <div className="mx-auto max-w-3xl">
        <h1 className="nido-page-title">A place for everything</h1>
        <div className="nido-markdown mt-[var(--content-title-gap)]">
          <p>
            The same page typography renders in both approved themes. Diacritics: español, français,
            Português, Malmö, Ålesund.
          </p>
          <p>
            Adjacent paragraphs use a 16px spacing token, separate from the 1.6 line height used for
            comfortable long-form reading.
          </p>
          <p>
            Inline code such as <code>nido settings list</code> uses the editor font on a tint of
            the text color.
          </p>
          <h1>Heading one</h1>
          <p>Large headings use semibold Manrope, 1.2 line height, and -0.02em tracking.</p>
          <h2>Heading two</h2>
          <p>
            Content spacing remains semantic rather than added independently by every component.
          </p>
          <h3>Heading three</h3>
          <h4>Heading four</h4>
          <h5>Heading five</h5>
          <h6>Heading six</h6>
          <p>
            The base reading font remains 16px. Separate UI typography can stay denser for controls,
            navigation, and tables.
          </p>
          <ul className="list-disc pl-6">
            <li>Organize pages</li>
            <li>Connect tools and repositories</li>
            <li>Keep context accessible</li>
          </ul>
          <blockquote className="border-divider border-l-2 pl-4">
            “Brand metaphor belongs primarily in the identity; product UI communicates function.”
          </blockquote>
          <pre className="bg-subtle rounded-nested border-divider text-editor-base border p-4 font-mono leading-[var(--type-editor-line)]">
            <code>const home = "Nido";</code>
          </pre>
        </div>
      </div>
    </div>
  ),
};

export const BundledFontAlternatives: Story = {
  globals: {
    uiFont: "geist",
    contentFont: "source-sans-3",
    editorFont: "jetbrains-mono",
  },
  render: () => (
    <div className="bg-background min-h-screen space-y-6 p-6 md:p-10">
      <h1 className="text-ui-title font-semibold">Independent bundled font slots</h1>
      <p className="text-ui-base">
        UI font: Geist — navigation and controls can switch independently.
      </p>
      <div className="bg-canvas rounded-viewer border-divider max-w-xl border p-5">
        <h2 className="nido-page-title">Page heading</h2>
        <p className="nido-markdown mt-4">
          Content font: Source Sans 3 — separate from the application UI font.
        </p>
      </div>
      <pre className="text-editor-base bg-canvas rounded-nested border-divider max-w-xl border p-5 font-mono leading-[var(--type-editor-line)]">
        Editor font: JetBrains Mono
      </pre>
      <p className="text-ui-sm text-muted-foreground">
        All three alternatives load from locally bundled assets rather than a font CDN.
      </p>
    </div>
  ),
};

/** Even a 1ms transition can leave the box at its old width until the next frame. */
export const ReducedMotionLayout: Story = {
  tags: ["!autodocs"],
  render: () => <div data-testid="box" className="bg-accent m-6 h-10 w-20" />,
  play: async ({ canvasElement }) => {
    const box = within(canvasElement).getByTestId("box");
    await expect(getComputedStyle(box).width).toBe("80px");
    box.style.width = "160px";
    await expect(getComputedStyle(box).width).toBe("160px");
  },
};
