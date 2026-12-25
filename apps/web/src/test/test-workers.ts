/**
 * Set NIDO_TEST_WORKERS to a positive integer to cap Vitest workers manually.
 * CI leaves it unset. An empty value also leaves the choice to the project.
 */
export function testWorkers(env: { NIDO_TEST_WORKERS?: string }): number | undefined {
  const chosen = env.NIDO_TEST_WORKERS;
  if (chosen === undefined || chosen === "") return undefined;
  if (!/^[1-9]\d*$/.test(chosen)) {
    throw new Error(`Unable to use NIDO_TEST_WORKERS="${chosen}": give a count, such as 2.`);
  }
  return Number(chosen);
}
