import { quotesNeeded } from "./text-search-messages.js";

/** Whether `error` is cac's: a command typed with an unknown option or a missing value or argument. */
export function isUsageError(error: unknown): error is Error {
  return error instanceof Error && error.name === "CACError";
}

/**
 * One plain line for cac's `message` about `nido <command>`, saying where its help is.
 * `argv` is what was typed, so an option is named as typed rather than as cac read it.
 * `takenBy` names the commands that do take an unknown option, if any.
 */
export function usageErrorMessage(
  message: string,
  command: string | undefined,
  argv: readonly string[],
  takenBy: (option: string) => string[] = () => [],
): string {
  // The shell may expand an unquoted pattern into several arguments.
  if (command === "find" && message.startsWith("Unused args: ")) {
    const words = wordsAfter("--text", argv);
    if (words.length > 1) return quotesNeeded(words);
    return 'Enter one name. Put patterns in quotes: `nido find "*.md"`.';
  }
  // cac types the matched command's name as optional.
  const typed = command ? `nido ${command}` : "nido";
  return `Unable to run \`${typed}\`: ${usageProblem(message, argv, takenBy)}. Run \`${typed} --help\` to see how to use it.`;
}

/** The option's value and the words right after it, up to the next option. */
function wordsAfter(option: string, argv: readonly string[]): string[] {
  const at = argv.findIndex((arg) => arg === option || arg.startsWith(`${option}=`));
  if (at < 0) return [];
  const joined = argv[at]!.startsWith(`${option}=`) ? [argv[at]!.slice(option.length + 1)] : [];
  const rest = argv.slice(at + 1);
  const end = rest.findIndex((arg) => arg.startsWith("-"));
  return [...joined, ...(end < 0 ? rest : rest.slice(0, end))];
}

function usageProblem(
  message: string,
  argv: readonly string[],
  takenBy: (option: string) => string[],
): string {
  const unknownOption = message.match(/^Unknown option `(.+)`$/)?.[1];
  if (unknownOption) {
    const typed = typedOption(unknownOption, argv);
    const others = takenBy(unknownOption.replace(/^-+/, "")).map((other) => `\`nido ${other}\``);
    if (others.length) return `${typed} is for ${listOf(others, "disjunction")}`;
    return `it has no ${typed} option`;
  }
  // cac names the option as declared, such as `-n, --nest <name>`.
  const valueMissing = message.match(/^option `(.+)` value is missing$/)?.[1];
  if (valueMissing) return `${typedName(valueMissing, argv)} needs a value`;
  const unused = message.match(/^Unused args: (.+)$/)?.[1];
  if (unused) {
    const extras = [...unused.matchAll(/`([^`]*)`/g)].map(([, arg]) => `"${arg}"`);
    return `it doesn't take ${listOf(extras, "disjunction")}`;
  }
  const required = message.match(/^missing required args for command `\S+ (.+)`$/)?.[1];
  if (required)
    return `it needs ${listOf(required.match(/<[^>]+>/g) ?? ["more arguments"], "conjunction")}`;
  return message;
}

/** Which of a declared option's names, such as `-n, --nest <name>`, was typed; the last one otherwise. */
function typedName(declared: string, argv: readonly string[]): string {
  const names = declared.match(/--?[\w-]+/g) ?? [declared];
  return (
    names.find((name) => argv.some((arg) => arg.split("=")[0] === name)) ?? names.at(-1) ?? declared
  );
}

/** The typed token cac reported as `reported`: cac camel-cases names and reads `--no-x` as `--x`. */
function typedOption(reported: string, argv: readonly string[]): string {
  const key = reported.replace(/^-+/, "");
  const token = argv.find((arg) => {
    const name = arg.match(/^--?([^=]+)/)?.[1];
    return name !== undefined && [name, name.replace(/^no-/, "")].some((n) => camelCase(n) === key);
  });
  return token?.split("=")[0] ?? reported;
}

// The same rule cac uses for option names.
export function camelCase(name: string): string {
  return name.replaceAll(
    /([a-z])-([a-z])/g,
    (_, before: string, after: string) => before + after.toUpperCase(),
  );
}

export function listOf(items: string[], type: "conjunction" | "disjunction"): string {
  return new Intl.ListFormat("en", { type }).format(items);
}
