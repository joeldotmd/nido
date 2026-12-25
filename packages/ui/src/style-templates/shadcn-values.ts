import data from "./shadcn-values.json";

/** shadcn's eight Base UI styles. */
export const shadcnStyles = [
  "luma",
  "rhea",
  "vega",
  "nova",
  "maia",
  "lyra",
  "mira",
  "sera",
] as const;

export type ShadcnStyle = (typeof shadcnStyles)[number];

/**
 * One part's compiled values: state, then property, then value. The state `&` is the part itself;
 * the others are the at-rules and then the selectors around it, joined by " >> ", with `&` for the
 * part.
 */
export type PartValues = Record<string, Record<string, string>>;

export type ShadcnValues = {
  /** Where the values come from: shadcn/ui's commit, its date, and a hash of each source file. */
  source: {
    repository: string;
    license: string;
    commit: string;
    date: string;
    /** The Tailwind version the style files were compiled with. */
    tailwind: string;
    files: Record<string, string>;
  };
  /** The theme values the compiled styles read, such as `--radius` and `--spacing`. */
  theme: Record<string, string>;
  /** Each style's values for every part in `parts.ts`. */
  styles: Record<ShadcnStyle, Record<string, PartValues>>;
};

/** shadcn's values, as `build-snapshot.ts` wrote them. */
export const shadcnValues: ShadcnValues = data;
