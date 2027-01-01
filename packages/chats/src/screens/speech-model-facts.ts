import type { SpeechModel, SpeechSpeed } from "../contract";

export const speedWords: Record<SpeechSpeed["kind"], { value: string; line: string }> = {
  live: { value: "Fast", line: "Displays words as you speak" },
  pauses: { value: "Medium", line: "Displays words at each pause" },
  slow: { value: "Slow", line: "Displays words at each pause, but takes longer" },
};

export const errorRateOf = ({ wordErrorRate }: SpeechModel) =>
  wordErrorRate === null ? null : `${wordErrorRate.toFixed(1)}%`;

/** Round the error rate first so the two percentages shown add up to 100%. */
export const accuracyOf = ({ wordErrorRate }: SpeechModel) =>
  wordErrorRate === null ? null : `${(100 - Number(wordErrorRate.toFixed(1))).toFixed(1)}%`;

export const languageCount = ({ languages }: SpeechModel) =>
  languages.length === 1 ? "1 language" : `${languages.length} languages`;

/** Languages the catalog names differently from Intl.DisplayNames. */
const catalogNames: Record<string, string> = {
  bn: "Bengali",
  fil: "Tagalog",
  mi: "Maori",
  nb: "Norwegian",
  nn: "Nynorsk",
};

/**
 * The languages with the most speakers worldwide, in descending order by total
 * speaker count. The list includes enough choices to fill the first three spots on the card.
 */
const mostSpoken = [
  "English",
  "Chinese",
  "Hindi",
  "Spanish",
  "Arabic",
  "French",
  "Bengali",
  "Portuguese",
  "Russian",
];

export const shownLanguages = 3;

/** If Intl.DisplayNames throws on the browser's language code, start with English when supported. */
function languageName(code: string): string | undefined {
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(code);
  } catch {
    return undefined;
  }
}

/**
 * The card shows up to three supported languages first, starting with the
 * browser's language, then English, then the most widely spoken languages.
 * The rest follow in alphabetical order.
 */
export function languagesFor(languages: readonly string[], locale: string): string[] {
  const code = locale.split("-")[0]!.toLowerCase();
  const own = catalogNames[code] ?? languageName(code);
  const first = [...new Set([own, ...mostSpoken])]
    .filter((name): name is string => name !== undefined && languages.includes(name))
    .slice(0, shownLanguages);
  const rest = languages.filter((name) => !first.includes(name));
  return [...first, ...rest.toSorted((a, b) => a.localeCompare(b, "en"))];
}
