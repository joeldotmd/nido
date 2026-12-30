import pc from "picocolors";

export type CliColorMode = "auto" | "always" | "never";

function envHas(env: NodeJS.ProcessEnv, name: string): boolean {
  return Object.prototype.hasOwnProperty.call(env, name);
}

function envForcesColor(value: string | undefined): boolean {
  return value !== "0" && value !== "false";
}

function bunAnsiSupport(): boolean | undefined {
  // Bun's global isn't typed here, so read `Bun.color` without assuming its shape.
  const bun: unknown = Reflect.get(globalThis, "Bun");
  const color: unknown =
    typeof bun === "object" && bun !== null ? Reflect.get(bun, "color") : undefined;
  if (typeof color !== "function") return undefined;
  try {
    return Boolean(Reflect.apply(color, bun, ["red", "ansi"]));
  } catch {
    return undefined;
  }
}

export function isCliColorMode(value: unknown): value is CliColorMode {
  return value === "auto" || value === "always" || value === "never";
}

export function resolveCliColorEnabled(
  mode: CliColorMode = "auto",
  options: {
    env?: NodeJS.ProcessEnv;
    isTTY?: boolean;
    bunSupportsAnsi?: boolean | null;
  } = {},
): boolean {
  if (mode === "always") return true;
  if (mode === "never") return false;

  const env = options.env ?? process.env;
  if (envHas(env, "FORCE_COLOR")) return envForcesColor(env.FORCE_COLOR);
  if (envHas(env, "NO_COLOR")) return false;
  if (envHas(env, "CLICOLOR_FORCE")) return envForcesColor(env.CLICOLOR_FORCE);
  if (env.CLICOLOR === "0") return false;
  if (env.TERM === "dumb") return false;

  const bunSupport = "bunSupportsAnsi" in options ? options.bunSupportsAnsi : bunAnsiSupport();
  if (bunSupport !== undefined && bunSupport !== null) return bunSupport;
  return options.isTTY ?? Boolean(process.stdout.isTTY);
}

// Keep direct formatter/helper use deterministic. The CLI parser configures
// the runtime color policy before producing user-facing command output.
let colors = pc.createColors(false);
let colorEnabled = false;

export function configureCliColor(mode: CliColorMode = "auto"): boolean {
  colorEnabled = resolveCliColorEnabled(mode);
  colors = pc.createColors(colorEnabled);
  return colorEnabled;
}

export function isCliColorEnabled(): boolean {
  return colorEnabled;
}

export function heading(value: string): string {
  return colors.bold(value);
}

export function secondary(value: string): string {
  return colors.dim(value);
}

export function secondaryHeading(value: string): string {
  return colors.dim(colors.bold(value));
}

export function success(value: string): string {
  return colors.green(value);
}

export function successStrong(value: string): string {
  return colors.green(colors.bold(value));
}

export function warning(value: string): string {
  return colors.yellow(value);
}

export function warningStrong(value: string): string {
  return colors.yellow(colors.bold(value));
}

export function danger(value: string): string {
  return colors.red(value);
}

export function dangerStrong(value: string): string {
  return colors.red(colors.bold(value));
}

export function accent(value: string): string {
  return colors.cyan(value);
}

export function active(value: string): string {
  return colors.cyan(colors.bold(value));
}

export function command(value: string): string {
  return colors.cyan(value);
}

/** The part of a line that a text search matched. */
export function match(value: string): string {
  return colors.bold(value);
}

/** A path inside a sentence or a labeled field. Listings and trees keep theirs plain. */
export function path(value: string): string {
  return colors.cyan(value);
}

export function border(value: string): string {
  return colors.gray(value);
}

export function canceled(value: string): string {
  return colors.dim(colors.strikethrough(value));
}
