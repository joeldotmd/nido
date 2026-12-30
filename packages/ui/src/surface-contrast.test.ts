import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "bun:test";
import { STATUS_BUTTON_TINT } from "./status-tint";
import { syntaxColors } from "./syntax/highlighter";
import { bundledThemes } from "./themes";

// Worst-case contrast of floating surfaces (`.nido-floating-surface`), worked out from tokens.css:
// glass over pure black and pure white content, so a token change can't make the text or the
// surface's edge hard to see. Also the title bar colors kept outside the stylesheet, which must
// follow its tokens, and error text and code colors on the surfaces they sit on.

const css = readFileSync(path.join(import.meta.dirname, "tokens.css"), "utf8");

type Rgba = { r: number; g: number; b: number; a: number };

/** The custom properties the top-level rules with this exact selector set, later rules winning. */
function declarations(selector: string): Map<string, string> {
  const found = new Map<string, string>();
  let start = css.indexOf(`\n${selector} {\n`);
  if (start === -1) throw new Error(`No "${selector}" rule in tokens.css`);
  while (start !== -1) {
    const end = css.indexOf("\n}", start);
    const body = css.slice(start, end);
    for (const [, name, value] of body.matchAll(/^\s*(--[\w-]+):\s*([^;]+);/gm)) {
      if (name !== undefined && value !== undefined) found.set(name, value.trim());
    }
    start = css.indexOf(`\n${selector} {\n`, end);
  }
  return found;
}

/** A token's color, following `var()` through the given rules, most specific first. */
function token(name: string, rules: Map<string, string>[]): Rgba {
  const value = rules.find((rule) => rule.has(name))?.get(name);
  if (value === undefined) throw new Error(`${name} isn't set`);
  const reference = /^var\((--[\w-]+)\)$/.exec(value);
  if (reference?.[1] !== undefined) return token(reference[1], rules);
  return parseColor(value);
}

function parseColor(value: string): Rgba {
  const rgb = /^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)$/.exec(value);
  if (rgb) {
    const [r, g, b, a] = rgb.slice(1).map(Number);
    if (r !== undefined && g !== undefined && b !== undefined && a !== undefined) {
      return { r: r / 255, g: g / 255, b: b / 255, a };
    }
  }
  // A gray in OKLCH: its relative luminance is the lightness cubed.
  const gray = /^oklch\(([\d.]+) 0 0\)/.exec(value);
  if (gray?.[1] !== undefined) {
    const channel = toSrgb(Number(gray[1]) ** 3);
    return { r: channel, g: channel, b: channel, a: 1 };
  }
  const oklch = /^oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)/.exec(value);
  if (oklch) {
    const [lightness, chroma, hue] = oklch.slice(1).map(Number);
    if (lightness !== undefined && chroma !== undefined && hue !== undefined) {
      return fromOklch(lightness, chroma, hue);
    }
  }
  throw new Error(`Can't read the color ${value}; add its format here`);
}

/** OKLCH to sRGB, clipped to sRGB as browsers show it (Björn Ottosson's matrices). */
function fromOklch(lightness: number, chroma: number, hue: number): Rgba {
  const a = chroma * Math.cos((hue * Math.PI) / 180);
  const b = chroma * Math.sin((hue * Math.PI) / 180);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const channel = (linear: number) => toSrgb(Math.min(1, Math.max(0, linear)));
  return {
    r: channel(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: channel(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: channel(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
    a: 1,
  };
}

function toLinear(channel: number) {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

function toSrgb(linear: number) {
  return linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055;
}

/** `top` painted over an opaque `bottom`, blended in sRGB as browsers do. */
function over(top: Rgba, bottom: Rgba): Rgba {
  const mix = (a: number, b: number) => a * top.a + b * (1 - top.a);
  return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a: 1 };
}

function luminance({ r, g, b }: Rgba) {
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrast(one: Rgba, other: Rgba) {
  const [light, dark] = [luminance(one), luminance(other)].sort((x, y) => y - x);
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
}

const root = declarations(":root");
const dark = declarations(".dark");
const darkGlass = declarations('html[data-surface="dark-glass"]');
const darkGlassText = declarations(
  'html[data-surface="dark-glass"]:not(.dark) .nido-floating-surface',
);

const themes = { light: [root], dark: [dark, root] };
const backdrops = {
  black: parseColor("rgb(0 0 0 / 1)"),
  white: parseColor("rgb(255 255 255 / 1)"),
};

/** Each Surface style in each theme: the token rules that apply, and where the text color comes from. */
const cases = Object.entries(themes).flatMap(([theme, rules]) => [
  { style: "glass", theme, rules, fill: "--surface-floating-bg", text: rules },
  { style: "solid", theme, rules, fill: "--surface-floating-solid", text: rules },
  {
    style: "dark glass",
    theme,
    rules: [darkGlass, ...rules],
    fill: "--surface-floating-bg",
    text: theme === "light" ? [darkGlassText, ...rules] : rules,
  },
  {
    style: "dark glass, solid",
    theme,
    rules: [darkGlass, ...rules],
    fill: "--surface-floating-solid",
    text: theme === "light" ? [darkGlassText, ...rules] : rules,
  },
]);

describe("floating surfaces over pure black and white", () => {
  for (const { style, theme, rules, fill, text } of cases) {
    for (const [name, backdrop] of Object.entries(backdrops)) {
      const surface = over(token(fill, rules), backdrop);

      // Icons take the text color, so text at 4.5:1 also gives icons their 3:1.
      it(`${style} in the ${theme} theme keeps text and icons at 4.5:1 over ${name}`, () => {
        expect(contrast(token("--foreground", text), surface)).toBeGreaterThanOrEqual(4.5);
      });

      // A button turns gray when it’s on or under the pointer.
      // In the dark theme, the gray under the pointer is half transparent.
      it(`${style} in the ${theme} theme over ${name} keeps icons at 4.5:1 on buttons that are on or hovered`, () => {
        const accent = token("--accent", text);
        const hovered = theme === "dark" ? over({ ...accent, a: 0.5 }, surface) : accent;
        for (const fill of [accent, hovered]) {
          expect(contrast(token("--foreground", text), fill)).toBeGreaterThanOrEqual(4.5);
        }
      });

      it(`${style} in the ${theme} theme keeps its edge at 3:1 over ${name}`, () => {
        const edge = over(token("--surface-floating-border", rules), surface);
        const seen = Math.max(contrast(surface, backdrop), contrast(edge, backdrop));
        expect(seen).toBeGreaterThanOrEqual(3);
      });
    }
  }
});

describe("an open table handle", () => {
  for (const [theme, rules] of Object.entries(themes)) {
    it(`keeps its icon at 3:1 in the ${theme} theme`, () => {
      const icon = token("--primary-foreground", rules);
      expect(contrast(icon, token("--primary", rules))).toBeGreaterThanOrEqual(3);
    });
  }
});

describe("the glass message box", () => {
  /**
   * How dark the blurred reply gets behind the box, measured in Chromium as a fraction
   * of the text color.
   */
  const INK = 0.31;

  for (const [theme, rules] of Object.entries(themes)) {
    const canvas = token("--canvas", rules);
    const typed = token("--foreground", rules);

    for (const [name, backdrop] of Object.entries(backdrops)) {
      it(`keeps draft text, Latest message text and arrow at 4.5:1 or higher over ${name} in ${theme}`, () => {
        const box = over(token("--message-glass-tall", rules), backdrop);
        expect(contrast(typed, box)).toBeGreaterThanOrEqual(4.5);
      });

      it(`keeps file errors at or above 4.5:1 over ${name} in the ${theme} theme`, () => {
        const patch = over(token("--message-glass-solid", rules), backdrop);
        expect(contrast(token("--destructive-text", rules), patch)).toBeGreaterThanOrEqual(4.5);
      });
    }

    for (const fill of ["--message-glass", "--message-glass-tall"]) {
      it(`keeps the placeholder at 4.5:1 on ${fill} over a reply in the ${theme} theme`, () => {
        const reply = over({ ...typed, a: INK }, canvas);
        const box = over(token(fill, rules), reply);
        expect(contrast(token("--muted-foreground", rules), box)).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});

/** A color as `#RRGGBB`, ignoring its alpha. */
function hex({ r, g, b }: Rgba) {
  const byte = (channel: number) =>
    Math.round(channel * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${byte(r)}${byte(g)}${byte(b)}`.toUpperCase();
}

describe("an installed app's title bar", () => {
  it("takes the tabs row's color in each theme", () => {
    expect(bundledThemes["nido-light"].chrome).toBe(hex(token("--chrome", themes.light)));
    expect(bundledThemes["nido-dark"].chrome).toBe(hex(token("--chrome", themes.dark)));
  });
});

describe("error text", () => {
  // Where `text-destructive-text` sits: the page, cards, sidebars, menus and a row under the
  // pointer. A focused destructive menu item tints its row with `--destructive`.
  const surfaces = ["--background", "--card", "--sidebar", "--popover", "--accent"];
  const focusTint = { light: 0.1, dark: 0.2 };

  for (const [theme, rules] of Object.entries(themes)) {
    const text = token("--destructive-text", rules);
    for (const surface of surfaces) {
      it(`keeps 4.5:1 on ${surface} in the ${theme} theme`, () => {
        expect(contrast(text, token(surface, rules))).toBeGreaterThanOrEqual(4.5);
      });
    }

    it(`keeps 4.5:1 on a focused destructive menu item in the ${theme} theme`, () => {
      const alpha = focusTint[theme as keyof typeof focusTint];
      const tint = { ...token("--destructive", rules), a: alpha };
      expect(contrast(text, over(tint, token("--popover", rules)))).toBeGreaterThanOrEqual(4.5);
    });
  }

  // Dark glass in the light theme: a floating surface takes the dark theme's text colors.
  const glassText = [darkGlassText, darkGlass, root];
  const glassFills = {
    "dark glass": token("--surface-floating-solid", glassText),
    "a row under the pointer on dark glass": token("--accent", glassText),
    "a focused destructive menu item on dark glass": over(
      { ...token("--destructive", glassText), a: focusTint.light },
      token("--surface-floating-solid", glassText),
    ),
  };
  for (const [name, fill] of Object.entries(glassFills)) {
    it(`keeps 4.5:1 on ${name} in the light theme`, () => {
      expect(contrast(token("--destructive-text", glassText), fill)).toBeGreaterThanOrEqual(4.5);
    });
  }
});

describe("dark glass in the light theme", () => {
  // Its copies of the dark theme's colors, on the glass and on the text over it.
  const glass = [darkGlass, root];
  const glassText = [darkGlassText, darkGlass, root];

  for (const name of darkGlass.keys()) {
    it(`takes ${name} from the dark theme`, () => {
      expect(token(name, glass)).toEqual(token(name, themes.dark));
    });
  }

  for (const name of darkGlassText.keys()) {
    it(`draws ${name} as the dark theme does`, () => {
      expect(token(name, glassText)).toEqual(token(name, themes.dark));
    });
  }
});

describe("the red bar", () => {
  // `bg-status-error`, with its words and its button's text, icon and outline in
  // `text-status-error-foreground`. A hovered or pressed button tints the bar with that color.
  for (const [theme, rules] of Object.entries(themes)) {
    const bar = token("--status-error", rules);
    const ink = token("--status-error-foreground", rules);
    const fills = {
      bar,
      ...Object.fromEntries(
        Object.entries(STATUS_BUTTON_TINT).map(([state, percent]) => [
          `a ${state} button`,
          over({ ...ink, a: percent / 100 }, bar),
        ]),
      ),
    };
    for (const [name, fill] of Object.entries(fills)) {
      it(`keeps text at 4.5:1 on ${name} in the ${theme} theme`, () => {
        expect(contrast(ink, fill)).toBeGreaterThanOrEqual(4.5);
      });
    }

    it(`keeps the button's outline and icon at 3:1 in the ${theme} theme`, () => {
      expect(contrast(ink, bar)).toBeGreaterThanOrEqual(3);
    });
  }

  it("tints a button by 16% at most", () => {
    for (const percent of Object.values(STATUS_BUTTON_TINT))
      expect(percent).toBeLessThanOrEqual(16);
  });
});

describe("choice colors", () => {
  const colors = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"];
  // Dark chips were hard to read at 4.5:1, so their text has a higher floor.
  const textFloors = [
    { theme: "light", rules: themes.light, floor: 4.5 },
    { theme: "dark", rules: themes.dark, floor: 7 },
  ];

  for (const color of colors) {
    for (const { theme, rules, floor } of textFloors) {
      it(`keeps ${color} text at ${floor}:1 on its fill in the ${theme} theme`, () => {
        const text = token(`--tint-${color}-foreground`, rules);
        const fill = token(`--tint-${color}`, rules);
        expect(contrast(text, fill)).toBeGreaterThanOrEqual(floor);
      });
    }

    it(`keeps the ${color} fill apart from the page in the dark theme`, () => {
      const fill = token(`--tint-${color}`, themes.dark);
      expect(contrast(fill, token("--canvas", themes.dark))).toBeGreaterThanOrEqual(1.5);
    });
  }
});

describe("the slider", () => {
  for (const [theme, rules] of Object.entries(themes)) {
    const track = token("--muted", rules);
    const fill = token("--primary", rules);
    const thumb = token("--primary-foreground", rules);
    it.each([
      ["thumb on the fill", thumb, fill],
      ["dots on the fill", over({ ...thumb, a: 0.75 }, fill), fill],
      ["dots on the track", token("--muted-foreground", rules), track],
    ])(`keeps contrast for the %s at or above 3:1 in the ${theme} theme`, (_, one, other) => {
      expect(contrast(one, other)).toBeGreaterThanOrEqual(3);
    });
  }
});

describe("search highlight contrast", () => {
  // Chats and code files use `--canvas`. Your messages use plain text on `--muted`.
  const texts = [
    { color: "--foreground", background: "--canvas" },
    { color: "--muted-foreground", background: "--canvas" },
    { color: "--link", background: "--canvas" },
    { color: "--foreground", background: "--muted" },
    { color: "--foreground", background: "--subtle" },
    // Pages and code files use the foreground color tested above for these three syntax colors.
    ...syntaxColors
      .filter((name) => !["comment", "keyword", "operator"].includes(name))
      .map((name) => ({ color: `--syntax-${name}`, background: "--canvas" })),
    // Chat highlights blend with `--subtle`, so links also need the normal text color.
    ...syntaxColors
      .filter((name) => !["comment", "keyword", "operator", "link"].includes(name))
      .map((name) => ({ color: `--syntax-${name}`, background: "--subtle" })),
  ];

  for (const [theme, rules] of Object.entries(themes)) {
    for (const mark of ["--search-match", "--search-match-current"]) {
      for (const { color, background } of texts) {
        it(`keeps ${color} at least 4.5:1 on ${mark} over ${background} in ${theme}`, () => {
          const fill = over(token(mark, rules), token(background, rules));
          expect(contrast(token(color, rules), fill)).toBeGreaterThanOrEqual(4.5);
        });
      }
    }
  }
});

describe("code colors", () => {
  // Page code blocks sit on `--subtle`; the editor sits on `--canvas`.
  const backgrounds = ["--subtle", "--canvas"];

  for (const [theme, rules] of Object.entries(themes)) {
    for (const color of syntaxColors) {
      for (const background of backgrounds) {
        it(`keeps --syntax-${color} at 4.5:1 on ${background} in the ${theme} theme`, () => {
          const text = token(`--syntax-${color}`, rules);
          expect(contrast(text, token(background, rules))).toBeGreaterThanOrEqual(4.5);
        });
      }
    }
  }

  // Dark glass in the light theme: code takes the dark theme's colors there. It sits on a solid
  // fill, never on see-through glass.
  const glass = [darkGlass, root];
  const glassText = [darkGlassText, darkGlass, root];
  const glassFills = { "solid dark glass": token("--surface-floating-solid", glass) };
  for (const color of syntaxColors) {
    for (const [name, fill] of Object.entries(glassFills)) {
      it(`keeps --syntax-${color} at 4.5:1 on ${name} in the light theme`, () => {
        expect(contrast(token(`--syntax-${color}`, glassText), fill)).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});
