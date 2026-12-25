// Rebuilds `shadcn-values.json` from a local checkout of shadcn/ui, compiled with the Tailwind
// version the Web app uses. Run it by hand, never in tests or CI:
//
//   bun packages/ui/src/style-templates/build-snapshot.ts <path to a shadcn/ui checkout>
//
// For each part in `parts.ts` it keeps every compiled property and value, grouped by state.
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { mappedShadcnParts } from "./parts";
import {
  shadcnStyles,
  type PartValues,
  type ShadcnStyle,
  type ShadcnValues,
} from "./shadcn-values";

if (!process.argv[2]) {
  console.error(
    "Usage: bun packages/ui/src/style-templates/build-snapshot.ts <shadcn/ui checkout>",
  );
  process.exit(1);
}
const checkout = path.resolve(process.argv[2]);

const repoRoot = path.resolve(import.meta.dir, "../../../..");
const webRequire = createRequire(path.join(repoRoot, "apps/web/package.json"));
// The Web app's own copy of a package. Not every package exports its package.json, so no resolve.
const packageFolder = (name: string) =>
  realpathSync(path.join(repoRoot, "apps/web/node_modules", name));
const output = path.join(import.meta.dir, "shadcn-values.json");

const styleFile = (style: ShadcnStyle) => `apps/v4/registry/styles/style-${style}.css`;
const sourceFiles = {
  theme: "apps/v4/app/globals.css",
  variants: "packages/shadcn/src/tailwind.css",
};

type TailwindCompile = (
  css: string,
  options: {
    base: string;
    polyfills: number;
    loadStylesheet: (
      id: string,
      base: string,
    ) => Promise<{ path: string; base: string; content: string }>;
  },
) => Promise<{ build(candidates: string[]): string }>;

const isCompile = (value: unknown): value is TailwindCompile => typeof value === "function";

const tailwind: { compile?: unknown } = await import(
  pathToFileURL(webRequire.resolve("tailwindcss")).href
);
const compile = tailwind.compile;
if (!isCompile(compile)) throw new Error("The Web app's tailwindcss has no compile().");

const tailwindPackage: unknown = JSON.parse(
  readFileSync(path.join(packageFolder("tailwindcss"), "package.json"), "utf8"),
);
const tailwindVersion =
  typeof tailwindPackage === "object" &&
  tailwindPackage !== null &&
  "version" in tailwindPackage &&
  typeof tailwindPackage.version === "string"
    ? tailwindPackage.version
    : undefined;
if (!tailwindVersion) throw new Error("The Web app's tailwindcss has no version.");

const git = (...args: string[]) => {
  const run = Bun.spawnSync(["git", "-C", checkout, ...args]);
  if (run.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${run.stderr.toString()}`);
  return run.stdout.toString().trim();
};

const read = (file: string) => readFileSync(path.join(checkout, file), "utf8");

async function loadStylesheet(id: string, base: string) {
  const file =
    id === "tailwindcss/theme.css"
      ? path.join(packageFolder("tailwindcss"), "theme.css")
      : id === "tw-animate-css"
        ? path.join(packageFolder("tw-animate-css"), "dist/tw-animate.css")
        : path.resolve(base, id);
  return { path: file, base: path.dirname(file), content: readFileSync(file, "utf8") };
}

// shadcn's radius scale and color names live in the first `@theme inline` block of globals.css.
const themeBlock = read(sourceFiles.theme).match(/@theme inline \{[\s\S]*?\n\}/)?.[0];
const radius = read(sourceFiles.theme)
  .match(/:root\s*\{[^}]*--radius:\s*([^;]+);/)?.[1]
  ?.trim();
if (!themeBlock || !radius)
  throw new Error(`No @theme inline block or --radius in ${sourceFiles.theme}`);

type CssNode =
  | { kind: "rule"; prelude: string; children: CssNode[] }
  | { kind: "decl"; property: string; value: string };

/** Parses Tailwind's compiled output: rules, at-rules and declarations, without comments. */
function parseCss(css: string): CssNode[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  let at = 0;
  const parseBlock = (): CssNode[] => {
    const nodes: CssNode[] = [];
    let start = at;
    let quote = "";
    let depth = 0;
    while (at < text.length) {
      const char = text[at];
      if (quote) {
        if (char === quote && text[at - 1] !== "\\") quote = "";
      } else if (char === '"' || char === "'") quote = char;
      else if (char === "(") depth++;
      else if (char === ")") depth--;
      else if (depth === 0 && char === "{") {
        const prelude = text.slice(start, at).trim().replace(/\s+/g, " ");
        at++;
        nodes.push({ kind: "rule", prelude, children: parseBlock() });
        start = at;
        continue;
      } else if (depth === 0 && (char === ";" || char === "}")) {
        const statement = text.slice(start, at).trim();
        const colon = statement.indexOf(":");
        if (statement && colon > 0 && !statement.startsWith("@")) {
          nodes.push({
            kind: "decl",
            property: statement.slice(0, colon).trim(),
            value: statement
              .slice(colon + 1)
              .trim()
              .replace(/\s+/g, " "),
          });
        }
        at++;
        if (char === "}") return nodes;
        start = at;
        continue;
      }
      at++;
    }
    return nodes;
  };
  return parseBlock();
}

/** Splits a selector list at its top-level commas. */
function splitSelectors(prelude: string) {
  const selectors: string[] = [];
  let depth = 0;
  let start = 0;
  for (let at = 0; at < prelude.length; at++) {
    const char = prelude[at];
    if (char === "(" || char === "[") depth++;
    else if (char === ")" || char === "]") depth--;
    else if (char === "," && depth === 0) {
      selectors.push(prelude.slice(start, at).trim());
      start = at + 1;
    }
  }
  selectors.push(prelude.slice(start).trim());
  return selectors;
}

/**
 * Collects each `cn-` part's declarations by state: `&` for the part itself, or the at-rules and
 * then the selectors around it, joined by " >> ".
 */
function collectParts(nodes: CssNode[], style: string) {
  const parts: Record<string, PartValues> = {};
  const add = (part: string, context: string[], property: string, value: string) => {
    // At-rules first, so `&:hover` inside `@media (hover: hover)` gets one name however it nests.
    const ordered = [
      ...context.filter((entry) => entry.startsWith("@")),
      ...context.filter((entry) => !entry.startsWith("@")),
    ];
    ((parts[part] ??= {})[ordered.join(" >> ") || "&"] ??= {})[property] = value;
  };
  const walk = (list: CssNode[], part: string | null, context: string[]) => {
    for (const node of list) {
      if (node.kind === "decl") {
        if (part) add(part, context, node.property, node.value);
      } else if (node.prelude.startsWith("@layer")) {
        walk(node.children, part, context);
      } else if (node.prelude.startsWith("@")) {
        walk(node.children, part, [...context, node.prelude]);
      } else if (part) {
        walk(node.children, part, [...context, node.prelude]);
      } else if (node.prelude === `.style-${style}`) {
        walk(node.children, null, context);
      } else {
        // `.style-luma .cn-x:a, .style-luma .cn-x:b` is the part `cn-x` in the state `&:a, &:b`.
        const byPart = new Map<string, string[]>();
        for (const selector of splitSelectors(node.prelude)) {
          const match = selector.match(/^(?:\.style-[\w-]+ )?\.(cn-[\w-]+)(.*)$/);
          if (match?.[1]) byPart.set(match[1], [...(byPart.get(match[1]) ?? []), `&${match[2]}`]);
        }
        for (const [found, states] of byPart) {
          const state = states.join(", ");
          walk(node.children, found, state === "&" ? context : [...context, state]);
        }
      }
    }
  };
  walk(nodes, null, []);
  return parts;
}

/** Adds the theme values a compiled style reads, such as `--spacing` and `--text-sm`, to `theme`. */
function collectTheme(nodes: CssNode[], theme: Record<string, string>) {
  const walk = (list: CssNode[]) => {
    for (const node of list) {
      if (node.kind !== "rule") continue;
      if (node.prelude === ":root, :host") {
        for (const child of node.children) {
          if (child.kind !== "decl") continue;
          const known = theme[child.property];
          if (known !== undefined && known !== child.value) {
            throw new Error(`Two values for ${child.property}: ${known} and ${child.value}`);
          }
          theme[child.property] = child.value;
        }
      } else walk(node.children);
    }
  };
  walk(nodes);
}

const variantsFile = path.join(checkout, sourceFiles.variants);
const valuesByStyle = new Map<ShadcnStyle, Record<string, PartValues>>();
const theme: Record<string, string> = { "--radius": radius };
for (const style of shadcnStyles) {
  const input = `
@import "tailwindcss/theme.css" layer(theme);
@import "tw-animate-css";
@import "${variantsFile}";
@custom-variant dark (&:is(.dark *));
${themeBlock}
@import "${path.join(checkout, styleFile(style))}" layer(base);
`;
  // No polyfills: each value appears once, in its modern form, with no `@supports` fallback.
  const compiled = await compile(input, { base: checkout, polyfills: 0, loadStylesheet });
  const nodes = parseCss(compiled.build([]));
  const parts = collectParts(nodes, style);
  // A style that sets nothing for a part gets no values for it, such as Lyra's dialog footer.
  valuesByStyle.set(
    style,
    Object.fromEntries(mappedShadcnParts.map((part) => [part, parts[part] ?? {}])),
  );
  collectTheme(nodes, theme);
}

const styleValues = (style: ShadcnStyle) => valuesByStyle.get(style) ?? {};
const styles: ShadcnValues["styles"] = {
  luma: styleValues("luma"),
  rhea: styleValues("rhea"),
  vega: styleValues("vega"),
  nova: styleValues("nova"),
  maia: styleValues("maia"),
  lyra: styleValues("lyra"),
  mira: styleValues("mira"),
  sera: styleValues("sera"),
};

const unstyled = mappedShadcnParts.filter((part) =>
  shadcnStyles.every((style) => Object.keys(styles[style][part] ?? {}).length === 0),
);
if (unstyled.length > 0) throw new Error(`No style sets ${unstyled.join(", ")}: check parts.ts.`);

const snapshot: ShadcnValues = {
  source: {
    repository: "https://github.com/shadcn-ui/ui",
    license: "MIT",
    commit: git("rev-parse", "HEAD"),
    date: git("show", "-s", "--format=%cI", "HEAD"),
    tailwind: tailwindVersion,
    files: Object.fromEntries(
      [...Object.values(sourceFiles), ...shadcnStyles.map(styleFile)].map((file) => [
        file,
        `sha256:${createHash("sha256")
          .update(readFileSync(path.join(checkout, file)))
          .digest("hex")}`,
      ]),
    ),
  },
  theme: Object.fromEntries(Object.entries(theme).sort(([a], [b]) => a.localeCompare(b))),
  styles,
};

writeFileSync(output, `${JSON.stringify(snapshot, null, 2)}\n`);
console.log(`Wrote ${path.relative(repoRoot, output)} from ${snapshot.source.commit}.`);
