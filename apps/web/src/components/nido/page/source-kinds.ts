import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";

/**
 * What the picker can switch a block to: a kind written as a colon fence (`fence`), or a code
 * block's language (`language`, null for plain text).
 */
export type SourceChoice =
  | { label: string; fence: string; language?: undefined }
  | { label: string; language: string | null; fence?: undefined };

/** The kinds, written as colon fences: first in the list. */
export const KINDS: readonly SourceChoice[] = [
  { label: "Math", fence: "math" },
  { label: "Diagram", fence: "mermaid" },
];

/** Lowlight's name for plain text, which the picker lists first, as a code block with none. */
const PLAIN_TEXT = "plaintext";

const PLAIN: SourceChoice = { label: "Plain text", language: null };

/** A language of `source-languages.json`: its name, its display name, and its short names. */
type SourceLanguage = { name: string; label: string; aliases: string[] };

/** The languages once loaded: the list, and each one by every name it's written with. */
interface Languages {
  choices: readonly SourceChoice[];
  byName: ReadonlyMap<string, SourceChoice>;
}

function languagesOf(table: readonly SourceLanguage[]): Languages {
  const choices: SourceChoice[] = [PLAIN];
  const byName = new Map<string, SourceChoice>();
  for (const { name, label, aliases } of table) {
    const choice = name === PLAIN_TEXT ? PLAIN : { label, language: name };
    if (choice !== PLAIN) choices.push(choice);
    for (const alias of aliases) byName.set(alias.toLowerCase(), choice);
  }
  // A language's own name before another's alias.
  for (const { name } of table) {
    const choice = name === PLAIN_TEXT ? PLAIN : choices.find((one) => one.language === name);
    if (choice !== undefined) byName.set(name, choice);
  }
  return { choices, byName };
}

let languages: Languages | null = null;
let loading: Promise<void> | null = null;

/**
 * Loads lowlight's languages once for every label and picker, outside the app's first script. A
 * failed load is forgotten, so the next call tries again.
 */
export function loadLanguages(): Promise<void> {
  loading ??= import("./source-languages.json").then(
    ({ default: table }) => {
      languages = languagesOf(table);
    },
    (error: unknown) => {
      loading = null;
      throw error;
    },
  );
  return loading;
}

export const languagesLoaded = () => languages !== null;

/** Plain text, then the languages A to Z, each with the name a code block is written with. */
export const languageChoices = (): readonly SourceChoice[] => languages?.choices ?? [];

/** The listed language a code block written with `language` has, if any. */
function listedLanguage(language: string | null): SourceChoice | null {
  const written = language?.trim().toLowerCase() ?? "";
  if (written === "") return PLAIN;
  return languages?.byName.get(written) ?? null;
}

/**
 * A code block's label: its language's name, "Plain text" with none, or as written, also until
 * the languages load.
 */
export function languageLabel(language: string | null): string {
  return listedLanguage(language)?.label ?? language ?? "";
}

/**
 * The kinds and languages whose names hold `query`, ignoring case, in the list's order. A language
 * also matches when one of its short names (`ts`, `yml`) starts with `query`, and comes first when
 * `query` is exactly one of them.
 */
export function matchingChoices(query: string): SourceChoice[] {
  const wanted = query.trim().toLowerCase();
  const named = languages?.byName.get(wanted);
  const short = new Set<SourceChoice>();
  for (const [name, choice] of languages?.byName ?? []) {
    if (name.startsWith(wanted)) short.add(choice);
  }
  const found = [...KINDS, ...languageChoices()].filter(
    (choice) => choice.label.toLowerCase().includes(wanted) || short.has(choice),
  );
  return named === undefined ? found : [named, ...found.filter((choice) => choice !== named)];
}

/** What a block is now, as the picker reads it. */
export type SourceBlockKind =
  { type: "code"; language: string | null } | { type: "fence"; name: string };

/** The listed choice a block is now, which the picker checks; null when it isn't listed. */
export function choiceOf(kind: SourceBlockKind): SourceChoice | null {
  if (kind.type === "code") return listedLanguage(kind.language);
  const name = kind.name.toLowerCase();
  return KINDS.find((choice) => choice.fence === name) ?? null;
}

/** What the block `node` is, for the picker, or null when it has no picker. */
export function sourceBlockKind(node: ProseMirrorNode): SourceBlockKind | null {
  if (node.type.name === "nidoCode") {
    const { language } = node.attrs;
    return { type: "code", language: typeof language === "string" ? language : null };
  }
  const { name } = node.attrs;
  return node.type.name === "opaque" && typeof name === "string" ? { type: "fence", name } : null;
}

/** Switches the block at `position` to `choice` in one undo step, keeping its text, key and ID. */
export function switchKind(
  state: EditorState,
  position: number,
  choice: SourceChoice,
): Transaction {
  const node = state.doc.nodeAt(position);
  const kind = node === null ? null : sourceBlockKind(node);
  // A block with no picker stays as it is, and the choice it has now changes nothing.
  if (node === null || kind === null || choiceOf(kind)?.label === choice.label) return state.tr;
  const { key, blockId, range } = node.attrs;
  const kept = { key, blockId, range };
  const { schema } = state;
  const switched =
    choice.fence === undefined
      ? schema.nodes.nidoCode!.create({ ...kept, language: choice.language }, node.content)
      : schema.nodes.opaque!.create(
          // A fence keeps the text it was read with, for a copy of it.
          node.type.name === "opaque"
            ? { ...node.attrs, label: choice.label, name: choice.fence }
            : { ...kept, label: choice.label, name: choice.fence },
          node.content,
        );
  return state.tr.replaceWith(position, position + node.nodeSize, switched);
}
