import type { IconRoleSource, SolarStyle } from "@nido/core/icon-roles";
import { createElement, type CSSProperties, type ReactNode } from "react";
import type { IconDrawing, IconNode } from "./icon-data-types";
import { bundledArtwork, HugeiconsIcon, LucideIcon, SolarIconBase } from "./ui-icon-sources";

const HUGEICONS_STROKE_WIDTH = 1.5;
const HUGEICONS_ACTIVE_STROKE_WIDTH = 2;
// Lucide's own default, matching the Modern File Icons folders that Project and Repository sit beside.
const LUCIDE_STROKE_WIDTH = 2;

export type IconSvgProps = {
  "aria-hidden": true;
  className: string;
  style: CSSProperties;
  "data-ui-icon"?: string;
};

/** Artwork to draw: an icon Nido bundles, or a drawing from the generated icon data files. */
export type IconArtworkSource =
  | { kind: "bundled"; artwork: NonNullable<ReturnType<typeof bundledArtwork>> }
  | { kind: "drawing"; source: IconRoleSource; drawing: IconDrawing };

type ArtworkProps = {
  artwork: IconArtworkSource;
  /** Whether to draw the active look; callers pass false for roles without one. */
  active: boolean;
  svgProps: IconSvgProps;
};

// Linear and Bold are separate artwork, swapped statically on the active state.
function solarStyle(active: boolean, styles: { inactive?: SolarStyle; active?: SolarStyle }) {
  return active ? (styles.active ?? "bold") : (styles.inactive ?? "linear");
}

type FlatIconNode = Extract<IconNode, { length: 2 }>;

// Hugeicons draws only flat nodes; the generator never nests them.
function isFlat(nodes: IconNode[]): nodes is FlatIconNode[] {
  return nodes.every((node) => node.length === 2);
}

function nodeElements(nodes: IconNode[]): ReactNode[] {
  return nodes.map(([tag, attrs, children], index) =>
    createElement(tag, { key: index, ...attrs }, children && nodeElements(children)),
  );
}

/** Draws icon artwork in Nido's style: the library's renderer, stroke and Solar Linear/Bold. */
export function IconArtwork({ artwork, active, svgProps }: ArtworkProps) {
  const hugeiconsStroke = active ? HUGEICONS_ACTIVE_STROKE_WIDTH : HUGEICONS_STROKE_WIDTH;

  if (artwork.kind === "bundled") {
    const bundled = artwork.artwork;
    switch (bundled.library) {
      case "hugeicons":
        return (
          <HugeiconsIcon
            icon={bundled.icon}
            color="currentColor"
            strokeWidth={hugeiconsStroke}
            {...svgProps}
          />
        );
      case "lucide": {
        const BundledIcon = bundled.icon;
        return <BundledIcon strokeWidth={LUCIDE_STROKE_WIDTH} {...svgProps} />;
      }
      case "solar": {
        // `isolated` pins currentColor and Solar's 1.5 Linear stroke instead of reading a SolarProvider.
        const SolarIcon = bundled.icon[solarStyle(active, bundled)];
        return <SolarIcon isolated {...svgProps} />;
      }
    }
  }

  const { source, drawing } = artwork;
  if (source.library === "solar") {
    if (Array.isArray(drawing)) return null;
    const style = solarStyle(active, source);
    return (
      <SolarIconBase isolated iconName={`${source.name}-${style}`} {...svgProps}>
        {nodeElements(drawing[style])}
      </SolarIconBase>
    );
  }
  if (!Array.isArray(drawing)) return null;
  if (source.library === "hugeicons") {
    if (!isFlat(drawing)) return null;
    return (
      <HugeiconsIcon
        icon={drawing}
        color="currentColor"
        strokeWidth={hugeiconsStroke}
        {...svgProps}
      />
    );
  }
  // Lucide's `Icon` draws its children after its own (here empty) nodes, with the same markup.
  return (
    <LucideIcon iconNode={[]} strokeWidth={LUCIDE_STROKE_WIDTH} {...svgProps}>
      {nodeElements(drawing)}
    </LucideIcon>
  );
}
