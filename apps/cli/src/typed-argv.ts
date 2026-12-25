import type { CAC } from "cac";
import { camelCase } from "./usage-error.js";

type TypedValue = string | boolean;

/**
 * The options whose value is a number, by cac's camel-cased name. Every other value option keeps
 * what was typed. An option that is a number must be listed here, or its command receives text.
 */
export const NUMBER_OPTIONS: ReadonlySet<string> = new Set(["limit", "depth", "maxEntries"]);

/**
 * Puts back, as typed, the value of every option that takes a name, path, pattern or ID, every flag
 * that takes none, and every argument. cac's parser reads a number-like value as a number, so
 * `--id 007` would arrive as 7 and a long ID as 1.9e+30. The options in `NUMBER_OPTIONS` stay
 * numbers. Options not given keep their default. A repeated option that takes a value stays a
 * list, and a repeated flag is as the last one says.
 */
export function keepArgvAsTyped(cli: CAC): void {
  const declared = [...cli.globalCommand.options, ...(cli.matchedCommand?.options ?? [])];
  const booleans = new Set(declared.filter((option) => option.isBoolean).flatMap((o) => o.names));
  const { options, words } = typedArgv(cli.rawArgs.slice(2), booleans);
  // cac drops the command's name from its arguments.
  cli.args = cli.matchedCommandName === undefined ? words : words.slice(1);
  for (const option of declared) {
    if (NUMBER_OPTIONS.has(option.name)) continue;
    // Like cac, the name typed first wins when an option is given by more than one of its names.
    const values = [...options].find(([name]) => option.names.includes(name))?.[1];
    if (values === undefined) continue;
    // A flag given twice is as the last one says.
    const value = option.isBoolean ? values.at(-1) : values.length === 1 ? values[0] : values;
    for (const name of option.names) cli.options[name] = value;
  }
}

/**
 * Collect each option's values in the order typed, keyed by cac's camel-cased name, and the
 * arguments. Follow cac for `--name value`, `--name=value`, `-abc value` (only `c` gets the value),
 * `--no-x` (false) and missing values (true). Keep every word after `--` as an argument as typed,
 * including those starting with `-`. cac only stores them in `options["--"]`.
 *
 * A boolean option takes only `true` or `false` as a value, read as a boolean. Any other following
 * word stays an argument. Camel-case boolean names here too: cac registers them that way but
 * matches the spelling as typed, so its parser lets `--show-hidden` swallow the next word.
 */
function typedArgv(
  argv: readonly string[],
  booleans: ReadonlySet<string>,
): { options: Map<string, TypedValue[]>; words: string[] } {
  const options = new Map<string, TypedValue[]>();
  const words: string[] = [];
  const add = (name: string, value: TypedValue) => {
    const key = camelCase(name);
    options.set(key, [...(options.get(key) ?? []), value]);
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg === "--") {
      words.push(...argv.slice(i + 1));
      break;
    }
    const dashes = arg.match(/^-*/)?.[0].length ?? 0;
    if (dashes === 0) {
      words.push(arg);
      continue;
    }
    if (arg.startsWith("no-", dashes)) {
      options.set(camelCase(arg.slice(dashes + 3)), [false]);
      continue;
    }
    const equals = arg.indexOf("=", dashes + 1);
    const name = arg.slice(dashes, equals === -1 ? undefined : equals);
    const next = argv[i + 1];
    let value: TypedValue = true;
    if (equals !== -1 && equals + 1 < arg.length) value = arg.slice(equals + 1);
    else if (next !== undefined && !next.startsWith("-")) value = argv[++i] ?? true;
    const names = dashes === 2 ? [name] : [...name];
    names.forEach((each, index) => {
      const last = index === names.length - 1;
      if (!booleans.has(camelCase(each))) return add(each, last ? value : true);
      if (last && typeof value === "string" && value !== "true" && value !== "false") {
        words.push(value);
        return add(each, true);
      }
      add(each, last && typeof value === "string" ? value === "true" : true);
    });
  }
  return { options, words };
}
