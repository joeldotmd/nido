import { realpath } from "node:fs/promises";
import { loadRegisteredNests, type ActionTurn, type RegisteredNest } from "@nido/core";
import type { NestQueue } from "./nest-queue.js";

/** `isFirst` is true if the other Nest comes first in real path order. */
export type OtherNest = { nest: RegisteredNest; isFirst: boolean };

/**
 * Match the second Nest by real path in the Home's list of registered Nests.
 * Return null if the turn names no second Nest, there's no match, or the lookup fails.
 */
export async function otherNestOf(
  homePath: string,
  nest: RegisteredNest,
  turn: ActionTurn,
): Promise<OtherNest | null> {
  if (turn.kind !== "alone" || !turn.other) return null;
  try {
    const [own, other] = await Promise.all([
      realpath(nest.rootPath),
      realpath(turn.other.nestRoot),
    ]);
    for (const entry of await loadRegisteredNests(homePath)) {
      const root = await realpath(entry.rootPath).catch(() => null);
      if (root === other) return { nest: entry, isFirst: other < own };
    }
  } catch {
    // The action can still report the problem when it runs in its own Nest.
  }
  return null;
}

/**
 * Pass `other` to hold both turns while `task` runs. Request them in real path order
 * so changes in opposite directions can't deadlock.
 */
export function takeTurn<T>(
  queue: NestQueue,
  nestId: string,
  turn: ActionTurn,
  task: () => Promise<T>,
  other: OtherNest | null = null,
): Promise<T> {
  switch (turn.kind) {
    case "alone": {
      if (!other || !turn.other) return queue.run(nestId, task, turn.paths);
      const own = { nestId, paths: turn.paths };
      const others = { nestId: other.nest.id, paths: turn.other.paths };
      return queue.runInBoth(other.isFirst ? [others, own] : [own, others], task);
    }
    case "receive":
      return queue.stage(nestId, turn.folder, task);
    case "together":
      return queue.share(nestId, task);
  }
}
