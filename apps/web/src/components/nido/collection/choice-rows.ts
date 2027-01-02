import type { FieldChoice, FieldDefinition, StatusGroup } from "@nido/core/fields-contract";

export const STATUS_GROUPS: readonly { group: StatusGroup; label: string }[] = [
  { group: "to-do", label: "To do" },
  { group: "in-progress", label: "In progress" },
  { group: "done", label: "Done" },
];

/** A row of the picker: a choice, or an offer to add one. */
export type ChoiceRow =
  | { kind: "choice"; choice: FieldChoice }
  /** `picked`: the value has it already, as one written in another app. */
  | { kind: "add"; name: string; picked: boolean };

export type ChoiceSection = { label: string | null; rows: ChoiceRow[] };

export const rowName = (row: ChoiceRow) => (row.kind === "choice" ? row.choice.name : row.name);

const same = (one: string, other: string) => one.toLowerCase() === other.toLowerCase();

/**
 * What the picker lists for `query`: the picked values its property doesn't list, to add; the
 * choices whose names have the query in them, a status's under its group; then the query itself, to
 * add, unless a choice has that name, whatever its capitals. The choice named `kept` stays listed.
 */
export function choiceSections(
  { type, choices }: Pick<FieldDefinition, "type" | "choices">,
  picked: readonly string[],
  query: string,
  kept?: string,
): ChoiceSection[] {
  const wanted = query.trim();
  const found = (name: string) => name.toLowerCase().includes(wanted.toLowerCase());
  const unlisted = picked.filter((name) => !choices.some((choice) => choice.name === name));
  const rows = (some: readonly FieldChoice[]): ChoiceRow[] =>
    some
      .filter(({ name }) => found(name) || name === kept)
      .map((choice) => ({ kind: "choice", choice }));
  const taken = [...unlisted, ...choices.map(({ name }) => name)].some((name) =>
    same(name, wanted),
  );
  const sections: ChoiceSection[] = [
    {
      label: null,
      rows: unlisted.filter(found).map((name) => ({ kind: "add", name, picked: true })),
    },
    ...(type === "status"
      ? [
          { label: null, rows: rows(choices.filter(({ group }) => group === null)) },
          ...STATUS_GROUPS.map(({ group, label }) => ({
            label,
            rows: rows(choices.filter((choice) => choice.group === group)),
          })),
        ]
      : [{ label: null, rows: rows(choices) }]),
    {
      label: null,
      rows: wanted === "" || taken ? [] : [{ kind: "add", name: wanted, picked: false }],
    },
  ];
  return sections.filter((section) => section.rows.length > 0);
}
