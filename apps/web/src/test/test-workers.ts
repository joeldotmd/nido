/**
 * NIDO_TEST_WORKERS caps how many Vitest workers run at once, as a count; anything else throws.
 * Unset or empty leaves Vitest's own default. CI sets it on the self-hosted Linux runners
 * (`.github/actions/check`).
 */
export function testWorkers(env: { NIDO_TEST_WORKERS?: string }): number | undefined {
  const chosen = env.NIDO_TEST_WORKERS;
  if (chosen === undefined || chosen === "") return undefined;
  if (!/^[1-9]\d*$/.test(chosen)) {
    throw new Error(`Unable to use NIDO_TEST_WORKERS="${chosen}": give a count, such as 2.`);
  }
  return Number(chosen);
}
