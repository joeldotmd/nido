// The Web app's build-time code and scripts (the icon data generator, `vite.config.ts`,
// `scripts/diagnose-storybook.ts`) import this file by its path, so it imports nothing.

/** Whether `value` is a plain object (not null or an array), so its keys can be read. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
