import horizontalDark from "@/assets/brand/lockups/nido-horizontal-lockup-dark.png";
import horizontalLight from "@/assets/brand/lockups/nido-horizontal-lockup-light.png";
import stackedDark from "@/assets/brand/lockups/nido-stacked-lockup-dark.png";
import stackedLight from "@/assets/brand/lockups/nido-stacked-lockup-light.png";
import symbol from "@/assets/brand/logo.png";
import textmarkInk from "@/assets/brand/textmark-ink.png";
import textmarkWhite from "@/assets/brand/textmark-white.png";
import { cn } from "@/lib/utils";

export type NidoLogoVariant = "symbol" | "textmark" | "horizontal" | "stacked";

/**
 * The app-ready artwork in `assets/brand/`. Each file already holds at least the brand's clear
 * space (`docs/brand/README.md`) around the mark, so the image box is the protected area. The
 * symbol is the same on light and dark themes; the word "nido" is Nido Ink on light and white on
 * dark.
 */
const artwork: Record<
  NidoLogoVariant,
  { light: string; dark: string; width: number; height: number; minSize: number }
> = {
  symbol: { light: symbol, dark: symbol, width: 1536, height: 1536, minSize: 16 },
  textmark: { light: textmarkInk, dark: textmarkWhite, width: 3192, height: 1528, minSize: 24 },
  horizontal: {
    light: horizontalLight,
    dark: horizontalDark,
    width: 4556,
    height: 1668,
    minSize: 24,
  },
  stacked: { light: stackedLight, dark: stackedDark, width: 2232, height: 2384, minSize: 48 },
};

type NidoLogoProps = {
  variant?: NidoLogoVariant;
  /** The image's height in pixels, clear space included; never below the variant's minimum. */
  size: number;
  /** Set when the word "Nido" is shown as text right next to the logo, so it isn't read twice. */
  decorative?: boolean;
  className?: string;
};

/** Use the supplied artwork without redrawing or stretching it. */
export function NidoLogo({
  variant = "symbol",
  size,
  decorative = false,
  className,
}: NidoLogoProps) {
  const art = artwork[variant];
  const height = Math.max(size, art.minSize);
  const width = Math.round((height * art.width) / art.height);
  const alt = decorative ? "" : "Nido";
  if (art.light === art.dark) {
    return <img src={art.light} alt={alt} width={width} height={height} className={className} />;
  }
  return (
    <>
      <img
        src={art.light}
        alt={alt}
        width={width}
        height={height}
        className={cn("dark:hidden", className)}
      />
      <img
        src={art.dark}
        alt={alt}
        width={width}
        height={height}
        className={cn("hidden dark:block", className)}
      />
    </>
  );
}
