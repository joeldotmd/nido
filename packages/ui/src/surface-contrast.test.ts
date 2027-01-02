import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "bun:test";
import { STATUS_BUTTON_TINT } from "./status-tint";
import { syntaxColors } from "./syntax/highlighter";
import { bundledThemes } from "./themes";

// Worst-case contrast of glass, worked out from tokens.css: over pure black and pure white content,
// from 70% to 100% opaque, so a token change can't make the text or the surface's edge hard to see. Also the title bar colors kept outside the stylesheet, which must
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
      if (name !== undefined && value !== undefined)
        found.set(name, value.trim().replace(/\s+/g, " "));
    }
    start = css.indexOf(`\n${selector} {\n`, end);
  }
  return found;
}

/**
 * A token's color, following `var()` through the given rules, most specific first. Glass fills and
 * the text on them depend on how opaque the glass is, in percent.
 */
function token(name: string, rules: Map<string, string>[], opacity = 100): Rgba {
  const value = rules.find((rule) => rule.has(name))?.get(name);
  if (value === undefined) throw new Error(`${name} isn't set`);
  const reference = /^var\((--[\w-]+)\)$/.exec(value);
  if (reference?.[1] !== undefined) return token(reference[1], rules, opacity);
  // Read color-mix from the tokens so the test follows the actual tint.
  const mix = /^color-mix\(in srgb, var\((--[\w-]+)\) (\d+)%, var\((--[\w-]+)\)\)$/.exec(value);
  if (mix?.[1] !== undefined && mix[3] !== undefined) {
    return over({ ...token(mix[1], rules), a: Number(mix[2]) / 100 }, token(mix[3], rules));
  }
  const onGlass =
    /^color-mix\( ?in srgb, (.+), (black|white) clamp\(0%, \(([\d.]+)% - var\(--glass-opacity\)\) \* ([\d.]+), 100%\) ?\)$/.exec(
      value,
    );
  if (onGlass?.[1] !== undefined) {
    const share = Math.min(100, Math.max(0, (Number(onGlass[3]) - opacity) * Number(onGlass[4])));
    const end = onGlass[2] === "black" ? 0 : 1;
    return over({ r: end, g: end, b: end, a: share / 100 }, parseColor(onGlass[1]));
  }
  return parseColor(value.replace("var(--glass-opacity)", String(opacity / 100)));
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

const shared = declarations(":root");
/** Tokens worked out again wherever a part of the page has its own theme. */
const derived = declarations(":root,\n.dark,\n.light");
const light = new Map([...declarations(":root,\n.light"), ...derived]);
const dark = new Map([...derived, ...declarations(".dark")]);
const root = new Map([...shared, ...light]);

/** What only menus and popovers set, and the dark ones on top of that. */
const menu = declarations(".nido-menu-surface");
const darkMenu = declarations(".dark .nido-menu-surface:not(.light),\n.dark.nido-menu-surface");

/** The text colors a dark message box sets for itself. */
const darkMessage = declarations(
  ".dark .nido-message-glass:not(.light),\n.dark.nido-message-glass",
);

const themes = { light: [root], dark: [dark, root] };
const backdrops = {
  black: parseColor("rgb(0 0 0 / 1)"),
  white: parseColor("rgb(255 255 255 / 1)"),
};

/**
 * Each look a glass surface has, and the rules its colors come from. Inverted glass in light mode
 * takes its colors from the same rules as the dark theme.
 */
const looks = {
  "the light theme": [root],
  "the dark theme": [dark, root],
  "light glass on a dark page": [light, dark, shared],
};

/** How opaque glass may get, in percent. 100 stands for a solid surface. */
const opacities = [70, 75, 80, 85, 90, 95, 100];
const standard =
  100 -
  Number(
    /^calc\(100% - var\(--glass-transparency, (\d+)%\)\)$/.exec(
      root.get("--glass-opacity") ?? "",
    )?.[1],
  );

/** Glass over each backdrop, and a solid surface, which looks the same over both. */
function* surfaces(rules: Map<string, string>[]) {
  for (const opacity of opacities) {
    for (const [name, backdrop] of Object.entries(backdrops)) {
      const surface = over(token("--glass-fill", rules, opacity), backdrop);
      yield { on: `${opacity}% glass over ${name}`, opacity, surface, backdrop };
    }
  }
  yield { on: "a solid surface", opacity: 100, surface: token("--popover", rules), backdrop: null };
}

describe("glass", () => {
  it("uses an opacity that's checked here", () => {
    expect(opacities).toContain(standard);
  });

  for (const [look, rules] of Object.entries(looks)) {
    const isDark = rules === looks["the dark theme"];
    for (const { on, opacity, surface, backdrop } of surfaces(rules)) {
      // Icons take the text color, so text at 4.5:1 also gives icons their 3:1.
      it(`keeps text at 4.5:1 on ${on} in ${look}`, () => {
        for (const text of [
          "--foreground",
          "--glass-muted-foreground",
          "--glass-destructive-text",
          "--glass-link",
        ]) {
          expect(contrast(token(text, rules, opacity), surface)).toBeGreaterThanOrEqual(4.5);
        }
      });

      // A control turns gray when it's on or under the pointer.
      // In the dark theme, the gray under the pointer is half transparent.
      it(`keeps icons at 4.5:1 on controls that are on or hovered, on ${on} in ${look}`, () => {
        const accent = token("--accent", rules);
        const hovered = isDark ? over({ ...accent, a: 0.5 }, surface) : accent;
        for (const fill of [accent, hovered]) {
          expect(contrast(token("--foreground", rules), fill)).toBeGreaterThanOrEqual(4.5);
        }
      });

      it(`keeps text at 4.5:1 on a menu's highlighted row on ${on} in ${look}`, () => {
        const row = over(token("--glass-accent", rules, opacity), surface);
        for (const text of ["--glass-accent-foreground", "--glass-accent-muted-foreground"]) {
          expect(contrast(token(text, rules, opacity), row)).toBeGreaterThanOrEqual(4.5);
        }
      });

      // Their fill is 8% of the text color, and 12% when hovered or open.
      it(`keeps the model and mode names at 4.5:1 in the message box on ${on} in ${look}`, () => {
        const box = isDark ? [darkMessage, ...rules] : rules;
        for (const [name, tint] of [
          ["--foreground", 0.08],
          ["--foreground", 0.12],
          ["--accent-foreground", 0.12],
        ] as const) {
          const fill = over({ ...token("--foreground", box, opacity), a: tint }, surface);
          expect(contrast(token(name, box, opacity), fill)).toBeGreaterThanOrEqual(4.5);
        }
      });

      if (backdrop === null) continue;
      it(`keeps a control's edge at 3:1 on ${on} in ${look}`, () => {
        const edge = over(token("--glass-border", rules), surface);
        const seen = Math.max(contrast(surface, backdrop), contrast(edge, backdrop));
        expect(seen).toBeGreaterThanOrEqual(3);
      });
    }

    // If the highlight matched the menu, you couldn't tell which row had focus. Black and white
    // aren't the worst here: a fixed highlight color can match the glass over a gray in between.
    it(`keeps a menu's highlighted row apart from the menu over any gray in ${look}`, () => {
      const solid = token("--popover", rules);
      for (const opacity of opacities) {
        for (let gray = 0; gray <= 255; gray += 5) {
          const backdrop = parseColor(`rgb(${gray} ${gray} ${gray} / 1)`);
          const surface = over(token("--glass-fill", rules, opacity), backdrop);
          const row = over(token("--glass-accent", rules, opacity), surface);
          expect(contrast(row, surface)).toBeGreaterThanOrEqual(1.2);
        }
      }
      const row = over(token("--glass-accent", rules), solid);
      expect(contrast(row, solid)).toBeGreaterThanOrEqual(1.2);
    });

    it(`keeps a menu's divider lines apart from the menu over any gray in ${look}`, () => {
      const line = token("--border", isDark ? [darkMenu, menu] : [menu]);
      const apart = (surface: Rgba) =>
        expect(contrast(over(line, surface), surface)).toBeGreaterThanOrEqual(1.3);
      for (const opacity of opacities) {
        for (let gray = 0; gray <= 255; gray += 5) {
          const backdrop = parseColor(`rgb(${gray} ${gray} ${gray} / 1)`);
          apart(over(token("--glass-fill", rules, opacity), backdrop));
        }
      }
      apart(token("--popover", rules));
    });

    // Inline code in a menu: a solid patch, tinted with the text's own color.
    it(`keeps gray inline code at 4.5:1 in ${look}`, () => {
      for (const opacity of opacities) {
        for (const text of ["--glass-muted-foreground", "--glass-accent-muted-foreground"]) {
          const gray = token(text, rules, opacity);
          const patch = over({ ...gray, a: 0.12 }, token("--popover", rules));
          expect(contrast(gray, patch)).toBeGreaterThanOrEqual(4.5);
        }
      }
    });

    // A submenu that opens in place puts its rows on a solid gray patch.
    it(`keeps text at 4.5:1 on a submenu's patch in ${look}`, () => {
      const patch = over({ ...token("--foreground", rules), a: 0.05 }, token("--popover", rules));
      const row = over(token("--glass-accent", rules), patch);
      for (const opacity of opacities) {
        for (const text of ["--glass-muted-foreground", "--glass-destructive-text"]) {
          expect(contrast(token(text, rules, opacity), patch)).toBeGreaterThanOrEqual(4.5);
        }
        for (const text of ["--glass-accent-foreground", "--glass-accent-muted-foreground"]) {
          expect(contrast(token(text, rules, opacity), row)).toBeGreaterThanOrEqual(4.5);
        }
      }
    });

    it(`keeps red text at 4.5:1 on destructive actions in ${look}`, () => {
      for (const tint of ["--destructive-tint", "--destructive-tint-hover"]) {
        const fill = token(tint, rules);
        for (const opacity of opacities) {
          const red = token("--glass-destructive-text", rules, opacity);
          expect(contrast(red, fill)).toBeGreaterThanOrEqual(4.5);
          // In a menu's highlighted row, the shortcut beside the action is gray.
          if (tint !== "--destructive-tint") continue;
          const gray = token("--glass-accent-muted-foreground", rules, opacity);
          expect(contrast(gray, fill)).toBeGreaterThanOrEqual(4.5);
        }
      }
    });
  }

  it("a dark message box's text starts from --foreground", () => {
    // The page's --accent-foreground doesn't follow, so the box sets both.
    for (const text of ["--foreground", "--accent-foreground"]) {
      expect(token(text, [darkMessage], 200)).toEqual(token("--foreground", [dark]));
    }
  });

  // The formulas repeat the theme's colors, since a color can't be mixed from itself.
  for (const [theme, rules] of Object.entries(themes)) {
    for (const [onGlass, color] of [
      ["--glass-muted-foreground", "--muted-foreground"],
      ["--glass-destructive-text", "--destructive-text"],
      ["--glass-link", "--link"],
      ["--glass-accent-foreground", "--accent-foreground"],
      ["--glass-accent-muted-foreground", "--muted-foreground"],
    ] as const) {
      it(`${onGlass} starts from ${color} in the ${theme} theme`, () => {
        // At an opacity past 100%, no formula mixes anything in.
        expect(token(onGlass, rules, 200)).toEqual(token(color, rules));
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
});

describe("Inverted glass", () => {
  // `.light` and `.dark` give one part of the page the opposite theme, so neither may leave a
  // color behind that comes from the page around it.
  it("has a light value for every token the dark theme sets", () => {
    expect([...dark.keys()].filter((name) => !light.has(name))).toEqual([]);
  });

  it("works out every token made from a theme's color in each part of the page", () => {
    const themed = [...shared].filter(([, value]) =>
      [...value.matchAll(/var\((--[\w-]+)/g)].some(([, name]) => dark.has(name ?? "")),
    );
    expect(themed.map(([name]) => name)).toEqual([]);
  });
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

  // Code on a glass surface sits on a solid fill, never on see-through glass.
  for (const [look, rules] of Object.entries(looks)) {
    for (const color of syntaxColors) {
      it(`keeps --syntax-${color} at 4.5:1 on a solid surface in ${look}`, () => {
        const text = token(`--syntax-${color}`, rules);
        expect(contrast(text, token("--popover", rules))).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});
