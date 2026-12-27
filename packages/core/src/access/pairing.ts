import { createId } from "../utils/id.js";
import { recordAccess } from "./access-record.js";
import {
  createSecret,
  createSignInCode,
  hashSecret,
  normalizeSignInCode,
  secretMatches,
} from "./access-secrets.js";
import { updateAccessState, type AccessState } from "./access-state.js";

export const PAIRING_MS = 10 * 60_000;
export const MAX_WRONG_CODES = 20;

/** The link secret and printable code are available only when the pairing is made. */
export type NewPairing = { id: string; link: string; code: string; expiresAt: number };

/** Creates two ways to sign in once. Only their hashes go into the shared file. */
export async function createPairing(
  folder: string,
  now: number = Date.now(),
  madeBy?: string,
): Promise<NewPairing> {
  const pairing = {
    id: createId(),
    link: createSecret(),
    code: createSignInCode(),
    expiresAt: now + PAIRING_MS,
  };
  await updateAccessState(folder, (state) => {
    dropEndedPairings(state, now);
    state.pairings.push({
      id: pairing.id,
      linkHash: hashSecret(pairing.link),
      codeHash: hashSecret(normalizeSignInCode(pairing.code)),
      expiresAt: pairing.expiresAt,
      wrongCodes: 0,
      ...(madeBy !== undefined && { madeBy }),
    });
  });
  await recordAccess(
    folder,
    { event: "code-made", ...(madeBy !== undefined && { session: madeBy }) },
    now,
  );
  return pairing;
}

/** Removes expired pairings from the caller's state before it is saved. */
export function dropEndedPairings(state: AccessState, now: number): void {
  state.pairings = state.pairings.filter((pairing) => pairing.expiresAt > now);
}

/** Either the secret after `#` in the link or the code as typed. */
export type PairingProof = { link: string } | { code: string };

/** Consume the pairing and add the session in the same locked update. */
export function usePairing(
  state: AccessState,
  proof: PairingProof,
  now: number,
): { used: string | null; codesEnded: number } {
  dropEndedPairings(state, now);
  const matches =
    "link" in proof
      ? state.pairings.filter((pairing) => secretMatches(proof.link, pairing.linkHash))
      : state.pairings.filter(
          ({ codeHash }) =>
            codeHash !== null && secretMatches(normalizeSignInCode(proof.code), codeHash),
        );
  const match = matches[0];
  if (match) {
    state.pairings = state.pairings.filter((pairing) => pairing !== match);
    return { used: match.id, codesEnded: 0 };
  }
  let codesEnded = 0;
  if ("code" in proof) {
    // A wrong code identifies no pairing, so it counts against every code still waiting.
    for (const pairing of state.pairings) {
      if (pairing.codeHash === null) continue;
      pairing.wrongCodes += 1;
      if (pairing.wrongCodes < MAX_WRONG_CODES) continue;
      pairing.codeHash = null;
      codesEnded += 1;
    }
  }
  return { used: null, codesEnded };
}
