import { listOf } from "./usage-error.js";

/** What `nido create` makes, in the order its help lists them. */
export const CREATE_KINDS = [
  "page",
  "project",
  "field",
  "view",
  "folder",
  "markdown",
  "file",
] as const;

export type CreateKind = (typeof CREATE_KINDS)[number];

/** Other words `nido create` takes for a kind; messages use the kind's own word. */
export const CREATE_KIND_ALIASES: Readonly<Record<string, CreateKind>> = { directory: "folder" };

/** The kind a word names, by its own word or an alias. */
function createKindNamed(word: string | undefined): CreateKind | undefined {
  if (word !== undefined && Object.hasOwn(CREATE_KIND_ALIASES, word)) {
    return CREATE_KIND_ALIASES[word];
  }
  return CREATE_KINDS.find((kind) => kind === word);
}

/**
 * cac matches a command by one word, so `nido create page notes` becomes the one word
 * `create page`, the name of the Page command. Any other `create` stays for `create [kind]`.
 */
export function routeCreateKind(argv: string[]): string[] {
  if (argv[2] !== "create") return argv;
  const kind = createKindNamed(argv[3]);
  if (!kind) return argv;
  return [...argv.slice(0, 2), `create ${kind}`, ...argv.slice(4)];
}

/**
 * Why `nido create` can't tell what to make: no kind, an unknown one, or a known one typed after
 * an option, which `routeCreateKind` doesn't look past.
 */
export function createKindProblem(word: string | undefined): string {
  const kinds = listOf([...CREATE_KINDS], "disjunction");
  if (word === undefined) {
    return `Unable to run \`nido create\`: choose ${kinds}. Run \`nido create --help\` to see how to use it.`;
  }
  if (createKindNamed(word)) {
    return `Unable to run \`nido create\`: put options after \`${word}\`. Run \`nido create ${word} --help\` to see how to use it.`;
  }
  return `Unable to run \`nido create ${word}\`: choose ${kinds}. Run \`nido create --help\` to see how to use it.`;
}
