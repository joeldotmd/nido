import { realpath } from "node:fs/promises";
import type { OtherNestTurn } from "./context.js";

/**
 * Return null if the other root is missing, can't be resolved, or points to the same Nest.
 * A change can't take two turns in one Nest.
 */
export async function otherNestTurn(
  nestRoot: string,
  otherRoot: string | null | undefined,
  paths: readonly string[] | undefined,
): Promise<OtherNestTurn | null> {
  if (!otherRoot) return null;
  const [own, other] = await Promise.all(
    [nestRoot, otherRoot].map((root) => realpath(root).catch(() => null)),
  );
  return other && other !== own ? { nestRoot: otherRoot, paths: () => paths } : null;
}
