import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { cn } from "./cn";
import { styleTemplates } from "./style-templates/templates";
import { componentFiles, repoRoot } from "./testing/component-files";

// Components use named shapes from `tokens.css` so corners follow the selected style. Check for
// plain radius classes, `rounded-full`, fixed CSS radii, shared shapes with fixed values, and fixed
// ring widths. Skip stories, tests, and bare `rounded`, which also occurs in prose.

const tokens = readFileSync(path.join(repoRoot, "packages/ui/src/tokens.css"), "utf8");

/** The named shapes: each `--radius-<name>` that reads a `--shape-*` value. */
const shapes = new Set(
  [...tokens.matchAll(/--radius-([\w-]+):\s*var\(--shape-/g)].map(([, name]) => name),
);
const allowed = new Set([...shapes, "none"]);
const sides = ["t", "r", "b", "l", "s", "e", "tl", "tr", "br", "bl", "ss", "se", "es", "ee"];

// A `rounded-…` class, with any variant or `!` before it, up to the end of the class.
const classPattern = /(?<![\w-])rounded-([^\s"'`{}]+)/g;
// A CSS read of the plain scale: `var(--radius)` or `var(--radius-md)`.
const variablePattern = /var\(\s*--radius(?:-([\w-]+))?\s*[,)]/g;
// Match CSS declarations for all corners or an individual corner, such as `border-top-left-radius`.
const cornerPattern = /(?<![\w-])border-(?:[a-z]+-){0,2}radius:\s*([^;}]+)/g;
// Match fixed ring widths in utility classes and CSS shadows.
const ringClassPattern = /(?<![\w-])ring-(?:[1-9]\d*|\[[\d.]+(?:px|rem)\])(?![\w-])/g;
const ringShadowPattern = /0 0 0 [\d.]+(?:px|rem) var\(--ring\)/g;

/** The plain radius classes and variables in `source`. */
export function plainRadii(source: string): string[] {
  const found: string[] = [];
  for (const [match, value = ""] of source.matchAll(classPattern)) {
    const side = sides.find((prefix) => value.startsWith(`${prefix}-`));
    const shape = side === undefined ? value : value.slice(side.length + 1);
    if (!allowed.has(shape)) found.push(match);
  }
  for (const [match, name] of source.matchAll(variablePattern)) {
    if (name === undefined || !shapes.has(name)) found.push(match);
  }
  return found;
}

/** Find CSS radii other than zero, `inherit`, or a named shape. */
export function fixedCorners(css: string): string[] {
  return [...css.matchAll(cornerPattern)]
    .filter(([, value = ""]) => {
      const shape = /^var\(--(?:radius|shape)-([\w-]+)\)$/.exec(value.trim())?.[1];
      return !["0", "inherit"].includes(value.trim()) && !shapes.has(shape);
    })
    .map(([match]) => match.trim());
}

/** Find fixed ring widths. Ignore `ring-0` because it removes the ring. */
export function fixedRings(source: string): string[] {
  return [...source.matchAll(ringClassPattern), ...source.matchAll(ringShadowPattern)].map(
    ([match]) => match,
  );
}

/** Collect shape names and values from blocks whose selectors match `isStyleBlock`. */
function shapesSetIn(css: string, isStyleBlock: (selector: string) => boolean) {
  const values: [shape: string, value: string][] = [];
  for (const [, selector = "", body = ""] of css
    .replaceAll(/\/\*[\s\S]*?\*\//g, "")
    .matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!isStyleBlock(selector)) continue;
    for (const [, shape = "", value = ""] of body.matchAll(/--shape-([\w-]+):\s*([^;]+);/g)) {
      values.push([shape, value.trim()]);
    }
  }
  return values;
}

const styleBlock = (style: string) => `[data-style-template="${style}"]`;
const inAStyle = (selector: string) => /\[data-style-template="/.test(selector);

/**
 * Flag shared shapes that lack a shape reference or use a fixed length, the base radius, or
 * infinity.
 */
export function fixedShapes(css: string): string[] {
  return shapesSetIn(css, (selector) => !inAStyle(selector))
    .filter(
      ([, value]) =>
        !value.includes("var(--shape-") || /\d(?:px|rem)|var\(--radius\)|infinity/.test(value),
    )
    .map(([shape, value]) => `--shape-${shape}: ${value}`);
}

/**
 * Record the file, matching text, and reason for each exception. Set `times` when the same text
 * occurs more than once.
 */
type Allowed = { file: string; found: string; times?: number; why: string };

const nido = "apps/web/src/components/nido";
const settings = "apps/web/src/components/settings";
const chats = "packages/chats/src/screens";
const globals = "apps/web/styles/globals.css";

/** These indicators stay round in every style. */
const staysRound: Allowed[] = [
  {
    file: `${chats}/AgentInstall.tsx`,
    found: "rounded-full",
    why: "Keep the spinner circular as it rotates.",
  },
  {
    file: `${chats}/StepDetail.tsx`,
    found: "rounded-full",
    why: "Keep the 6 px status dot circular.",
  },
  {
    file: `${nido}/collection/ChoiceChip.tsx`,
    found: "rounded-full",
    why: "Keep the 7 px status dot circular.",
  },
  { file: globals, found: "border-radius: 9999px", why: "Keep the 8 px status dot circular." },
];

/** Remove each exception when the component starts using the selected style. */
const notFixedYet: Allowed[] = [
  {
    file: "apps/web/src/index.css",
    found: "border-radius: 9999px",
    why: "Scrollbar corners.",
  },
  {
    file: `${nido}/move/MoveProgress.tsx`,
    found: "rounded-full",
    times: 2,
    why: "Move progress bar and track.",
  },
  {
    file: `${nido}/preview/media-controls.tsx`,
    found: "rounded-full",
    times: 7,
    why: "Playback and volume slider tracks, fills, and handles.",
  },
  {
    file: "packages/ui/src/components/slider.tsx",
    found: "rounded-full",
    times: 5,
    why: "Stepped slider focus outline, track, stops, and handle.",
  },
  {
    file: "packages/ui/src/components/slider.tsx",
    found: "rounded-l-full",
    why: "Fill of the stepped slider.",
  },
  {
    file: `${settings}/SwitchSetting.tsx`,
    found: "rounded-full",
    why: "Placeholder for a switch.",
  },
  { file: `${nido}/AppTabs.tsx`, found: "rounded-full", why: "Close button on a tab." },
  {
    file: `${nido}/collection/ChoiceChip.tsx`,
    found: "rounded-full",
    why: "Choice chip in a Collection table.",
  },
  {
    file: `${nido}/collection/ChoiceChip.tsx`,
    found: "ring-1",
    why: "Outline for a choice missing from the property’s options.",
  },
  {
    file: `${nido}/collection/CellInput.tsx`,
    found: "ring-2",
    why: "Ring around the cell being edited.",
  },
  {
    file: `${nido}/collection/EditableCell.tsx`,
    found: "ring-2",
    why: "Focus ring on an editable cell.",
  },
  {
    file: `${nido}/collection/NewItemRow.tsx`,
    found: "ring-2",
    why: "Focus ring on the last row for adding an item.",
  },
  {
    file: `${nido}/collection/TitleCell.tsx`,
    found: "ring-1",
    why: "Outline of the Open button in a title cell.",
  },
  {
    file: `${nido}/collection/TitleCell.tsx`,
    found: "ring-2",
    times: 2,
    why: "Focus rings on the title and Open button in a row.",
  },
  {
    file: `${nido}/LayoutToggle.tsx`,
    found: "ring-1",
    why: "Focus rings on the Grid and List buttons.",
  },
  {
    file: `${nido}/NameTakenDialog.tsx`,
    found: "rounded-full",
    why: "Drag handle on the name conflict sheet.",
  },
  {
    file: `${nido}/new-item/NewItemButton.tsx`,
    found: "rounded-full",
    why: "New button on phones.",
  },
  {
    file: `${nido}/page/PhoneBar.tsx`,
    found: "rounded-full",
    times: 2,
    why: "Table and Block type buttons on the phone toolbar.",
  },
  {
    file: `${nido}/page/SelectionToolbar.tsx`,
    found: "rounded-full",
    why: "Toolbar for the current text selection.",
  },
  {
    file: `${nido}/page/SourcePicker.tsx`,
    found: "rounded-full",
    why: "Search field in the language picker.",
  },
  {
    file: `${nido}/preview/FileCard.tsx`,
    found: "rounded-full",
    why: "Placeholder for the Download button.",
  },
  {
    file: `${nido}/trash/TrashBar.tsx`,
    found: "rounded-full",
    why: "Restore and Delete buttons in the trash.",
  },
  {
    file: `${nido}/upload/UploadDropOverlay.tsx`,
    found: "rounded-full",
    why: "Label on the folder under the dragged files.",
  },
  {
    file: `${settings}/StyleTemplateSetting.tsx`,
    found: "ring-3",
    why: "Ring around the selected style card.",
  },
  {
    file: `${chats}/AgentInstall.tsx`,
    found: "rounded-full",
    why: "Cancel button during agent installation.",
  },
  {
    file: `${chats}/AgentInstall.tsx`,
    found: "ring-3",
    times: 2,
    why: "Rings for focused and selected agent tiles.",
  },
  {
    file: `${chats}/AgentMenu.tsx`,
    found: "rounded-full",
    why: "Model button in the message box.",
  },
  {
    file: `${chats}/MenuSheet.tsx`,
    found: "rounded-full",
    why: "Drag handle on the menu sheet.",
  },
  {
    file: `${chats}/ModeMenu.tsx`,
    found: "rounded-full",
    why: "Mode button in the message box.",
  },
  {
    file: `${chats}/PermissionCard.tsx`,
    found: "rounded-full",
    why: "Allow once and Deny buttons on a permission request.",
  },
  {
    file: `${chats}/StepDetail.tsx`,
    found: "rounded-full",
    why: "Drag handle on the step details sheet.",
  },
  {
    file: `${chats}/TodoList.tsx`,
    found: "rounded-full",
    why: "Check mark for a completed task.",
  },
  {
    file: `${chats}/JumpToLatest.tsx`,
    found: "rounded-full",
    why: "Pill shape of the Latest message button in a chat.",
  },
  {
    file: `${chats}/WaitingMessages.tsx`,
    found: "ring-2",
    why: "Focus ring around a waiting message in Chats.",
  },
  {
    file: "packages/ui/src/list-header/ListHeader.tsx",
    found: "rounded-full",
    why: "Search field in the sidebar header.",
  },
  {
    file: globals,
    found: "border-radius: 4px",
    why: "Ring around a divider while its block menu is open.",
  },
  {
    file: globals,
    found: "border-radius: 5px",
    why: "Highlights for the current link and text typed for page search or the slash menu.",
  },
  {
    file: globals,
    found: "border-radius: 7px",
    why: "Tint behind a block while its menu is open.",
  },
  {
    file: globals,
    found: "border-radius: 13px",
    times: 3,
    why: "Highlights for blocks and dividers changed elsewhere and for unsaved or retained text.",
  },
  {
    file: globals,
    found: "border-radius: 9px",
    times: 2,
    why: "List item highlights for external changes and unsaved or retained text.",
  },
  {
    file: globals,
    found: "border-radius: 9999px",
    times: 2,
    why: "Conflict tag, code language button, and callout type button.",
  },
  {
    file: globals,
    found: "border-radius: 21px",
    why: "Code blocks in chat replies.",
  },
  { file: globals, found: "border-radius: 15px", why: "Tables in chat replies." },
  {
    file: globals,
    found: "0 0 0 3px var(--ring)",
    times: 4,
    why: "Focus rings on previews, the Conflict tag, code language buttons, and rows.",
  },
];

/** Count each distinct match per file and sort the results as `<file>: <match> × <count>`. */
function counted(entries: { file: string; found: string; times?: number }[]): string[] {
  const counts = new Map<string, number>();
  for (const { file, found, times = 1 } of entries) {
    const key = `${file}: ${found}`;
    counts.set(key, (counts.get(key) ?? 0) + times);
  }
  return [...counts].map(([key, times]) => `${key} × ${times}`).sort();
}

describe("plain radius classes", () => {
  test("tokens.css names the shapes components use", () => {
    expect(shapes).toContain("control");
    expect(shapes).toContain("placeholder");
  });

  test("finds plain classes, fixed numbers and the plain scale's variables", () => {
    expect(plainRadii(`cn("animate-pulse rounded-md", className)`)).toEqual(["rounded-md"]);
    expect(plainRadii(`className="rounded-t-xl sm:rounded-lg"`)).toEqual([
      "rounded-t-xl",
      "rounded-lg",
    ]);
    expect(plainRadii(`"size-4 rounded-[4px] border"`)).toEqual(["rounded-[4px]"]);
    expect(plainRadii(`"rounded-full max-sm:rounded-t-full"`)).toEqual([
      "rounded-full",
      "rounded-t-full",
    ]);
    expect(plainRadii("border-radius: var(--radius-sm);")).toEqual(["var(--radius-sm)"]);
    expect(plainRadii("border-radius: var(--radius);")).toEqual(["var(--radius)"]);
  });

  test("leaves named shapes and none alone", () => {
    expect(
      plainRadii(
        `"rounded-control rounded-t-sheet data-open:rounded-none rounded-tab" var(--radius-nested)`,
      ),
    ).toEqual([]);
  });

  test("detects fixed CSS radii, including individual corners", () => {
    expect(fixedCorners("a { border-radius: 21px; } b { border-top-left-radius: 9999px }")).toEqual(
      ["border-radius: 21px", "border-top-left-radius: 9999px"],
    );
    expect(fixedCorners("border-radius: calc(var(--shape-card) + 2px);")).toHaveLength(1);
    expect(fixedCorners("border-radius: var(--shape-unknown);")).toHaveLength(1);
    expect(
      fixedCorners(
        "border-radius: 0; border-radius: inherit; border-radius: var(--radius-nested); border-radius: var(--shape-card);",
      ),
    ).toEqual([]);
  });

  test("detects fixed ring widths in classes and CSS shadows", () => {
    expect(fixedRings(`"focus-visible:ring-3 ring-[2px]"`)).toEqual(["ring-3", "ring-[2px]"]);
    expect(fixedRings("box-shadow: inset 0 0 0 3px var(--ring);")).toEqual([
      "0 0 0 3px var(--ring)",
    ]);
    expect(
      fixedRings(
        `"ring-0 ring-ring/50 ring-(length:--focus-ring-width)" 0 0 0 var(--focus-ring-width) var(--ring)`,
      ),
    ).toEqual([]);
  });

  test("flags shared shapes that use fixed radii", () => {
    expect(fixedShapes(":root { --shape-viewer: 26px; }")).toEqual(["--shape-viewer: 26px"]);
    expect(fixedShapes(":root { --shape-viewer: calc(var(--radius) * 2); }")).toHaveLength(1);
    expect(
      fixedShapes(
        `:root, [data-style-template] { --shape-viewer: var(--shape-card); } [data-style-template="lyra"] { --shape-card: 0; }`,
      ),
    ).toEqual([]);
  });

  test("matches every corner and ring exception to its expected file and count", () => {
    const files = componentFiles();
    expect(files.length).toBeGreaterThan(100);
    const found = files.flatMap((file) => {
      const source = readFileSync(path.join(repoRoot, file), "utf8");
      return [
        ...plainRadii(source),
        ...(file.endsWith(".css") ? fixedCorners(source) : []),
        ...fixedRings(source),
      ].map((match) => ({ file, found: match }));
    });
    // Compare exact counts so both new matches and obsolete exceptions fail the test.
    expect(counted(found)).toEqual(counted([...staysRound, ...notFixedYet]));
  });
});

describe("Named shapes", () => {
  test("derive shared radii from other shapes", () => {
    expect(fixedShapes(tokens)).toEqual([]);
  });

  test("define every radius in every style", () => {
    const shared = shapesSetIn(tokens, (selector) => !inAStyle(selector)).map(([shape]) => shape);
    for (const style of styleTemplates) {
      const own = shapesSetIn(tokens, (selector) => selector.includes(styleBlock(style)));
      const set = new Set([...shared, ...own.map(([shape]) => shape)]);
      expect({ style, missing: [...shapes].filter((shape) => !set.has(shape ?? "")) }).toEqual({
        style,
        missing: [],
      });
    }
  });

  test("use square corners in Sharp", () => {
    const sharp = shapesSetIn(tokens, (selector) => selector.includes(styleBlock("lyra")));
    const notSquare = sharp.filter(
      ([, value]) => !/^0(?:px)?$/.test(value) && !value.startsWith("var(--shape-"),
    );
    expect(notSquare).toEqual([]);
  });

  test("let the last radius class win in cn", () => {
    for (const shape of shapes) {
      expect(cn(`rounded-${shape}`, "rounded-none")).toBe("rounded-none");
      expect(cn("rounded-full", `rounded-${shape}`)).toBe(`rounded-${shape}`);
    }
  });
});
