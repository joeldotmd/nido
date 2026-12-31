/**
 * Opening search saves the edit and removes the field. Capture its row before it loses focus,
 * then look up the replacement button when search closes.
 */
export function afterPropertyEdit(field: Element | null): () => HTMLElement | null {
  const area = field?.closest('[role="group"][data-property-area]');
  const row = field?.closest("[data-property]");
  const value = row?.lastElementChild;
  const inValue = value?.contains(field ?? null) ?? false;
  return () => {
    if (!area?.isConnected) return null;
    if (inValue && row?.isConnected) return value?.querySelector("button") ?? null;
    // Renaming a property replaces its row, but the removed field still has the new name.
    const name = !inValue && field instanceof HTMLTextAreaElement ? field.value.trim() : null;
    // Search only Full's rows. Compact's values also have data-property, even when hidden.
    const rows = [...area.querySelectorAll<HTMLElement>(":scope > [data-property]")];
    const now = row?.isConnected ? row : rows.find(({ dataset }) => dataset.property === name);
    return now?.querySelector("button") ?? [...area.querySelectorAll("button")].at(-1) ?? null;
  };
}
