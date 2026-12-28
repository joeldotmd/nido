import { isTrustedHostname } from "../setup/web-env.js";
import { createId } from "../utils/id.js";
import { recordAccess, type AccessEvent } from "./access-record.js";
import { createSecret, hashSecret, secretMatches } from "./access-secrets.js";
import {
  accessStateStamp,
  readAccessState,
  updateAccessState,
  type AccessState,
  type BrowserSession,
} from "./access-state.js";
import { createCodeTries, TRIES_PAUSE_MS } from "./code-tries.js";
import { usePairing, type PairingProof } from "./pairing.js";
import { isProgramKey, proveProgramKey, readProgramKey } from "./program-key.js";

export const SESSION_UNUSED_LIMIT_MS = 30 * 24 * 60 * 60_000;
const SAVE_USE_AFTER_MS = 60_000;
const RENEW_COOKIE_AFTER_MS = 24 * 60 * 60_000;
const RECORDED_TRIES_PER_HOUR = 10;
const HOUR_MS = 60 * 60_000;

/** The visitor groups code attempts. The origin and Host can differ behind a proxy. */
export type SignInRequest = {
  proof: PairingProof;
  visitor: string;
  browser: string;
  origin: string;
  host: string;
};

/** Only a successful sign-in returns the token to set in the browser. */
export type SignInResult =
  | { status: "signed-in"; token: string; session: BrowserSession }
  | { status: "wrong-link" }
  | { status: "wrong-code" }
  | { status: "too-many-tries"; retryAfterMs: number };

/** Checks requests for one Home. Call `use` only after checking the page's origin. */
export type Access = {
  signIn(request: SignInRequest): Promise<SignInResult>;
  sessionFor(token: string, host: string): Promise<BrowserSession | null>;
  use(session: BrowserSession): { renewCookie: boolean };
  signedInIds(): Promise<ReadonlySet<string>>;
  isProgramKey(given: string): Promise<boolean>;
  proveProgramKey(challenge: string): Promise<string>;
  saveUses(): Promise<void>;
};

const usedRecently = (lastUsedAt: number, now: number) =>
  now - lastUsedAt < SESSION_UNUSED_LIMIT_MS;

/** Checks for an unexpired session on disk without extending its lifetime. */
export async function hasSignedInBrowser(
  folder: string,
  now: number = Date.now(),
): Promise<boolean> {
  const { state } = await readAccessState(folder);
  return state.sessions.some((session) => usedRecently(session.lastUsedAt, now));
}

/** The most recently used origin whose hostname the owner still trusts, if any. */
export async function lastSignInAddress(
  folder: string,
  trustedHosts: readonly string[],
): Promise<string | null> {
  const { state } = await readAccessState(folder);
  const last = state.sessions
    .filter(({ origin }) => isTrustedHostname(new URL(origin).hostname, trustedHosts))
    .sort((a, b) => b.lastUsedAt - a.lastUsedAt)[0];
  return last?.origin ?? null;
}

/** Share one instance across requests so concurrent code attempts count toward the same limit. */
export async function openAccess(
  folder: string,
  { now = Date.now }: { now?: () => number } = {},
): Promise<Access> {
  await readProgramKey(folder);
  const tries = createCodeTries();
  const uses = new Map<string, number>();
  let kept: { stamp: string; state: AccessState } | null = null;
  let recorded = { since: 0, count: 0 };

  const lastUse = (session: BrowserSession) =>
    Math.max(session.lastUsedAt, uses.get(session.id) ?? 0);

  async function currentState(): Promise<AccessState> {
    const stamp = await accessStateStamp(folder);
    if (kept?.stamp === stamp) return kept.state;
    const { state, problem } = await readAccessState(folder);
    if (problem) {
      await updateAccessState(folder, () => undefined);
      kept = null;
    } else {
      kept = { stamp, state };
    }
    return state;
  }

  // Limit log growth separately from the number of guesses a visitor gets.
  async function recordTry(event: AccessEvent): Promise<void> {
    if (now() - recorded.since > HOUR_MS) recorded = { since: now(), count: 0 };
    recorded.count += 1;
    if (recorded.count <= RECORDED_TRIES_PER_HOUR) await recordAccess(folder, event, now());
    else if (recorded.count === RECORDED_TRIES_PER_HOUR + 1) {
      await recordAccess(folder, { event: "tries-not-recorded" }, now());
    }
  }

  const renewed = new Set<string>();
  let saving: Promise<void> | null = null;

  async function saveUses(): Promise<void> {
    if (uses.size === 0) return;
    await updateAccessState(folder, (state) => {
      for (const session of state.sessions) {
        session.lastUsedAt = lastUse(session);
        if (renewed.delete(session.id)) session.cookieSentAt = now();
      }
      state.sessions = state.sessions.filter(({ lastUsedAt }) => usedRecently(lastUsedAt, now()));
    });
  }

  function saveUsesSoon(): void {
    saving ??= saveUses()
      .catch(() => undefined)
      .finally(() => {
        saving = null;
      });
  }

  async function couldMatch(proof: PairingProof): Promise<boolean> {
    const { pairings } = await currentState();
    return "link" in proof
      ? pairings.some(({ linkHash }) => secretMatches(proof.link, linkHash))
      : pairings.some(({ codeHash }) => codeHash !== null);
  }

  return {
    async signIn({ proof, visitor, browser, origin, host }) {
      if ("code" in proof) {
        const retryAfterMs = tries.start(visitor, now());
        if (retryAfterMs > 0) return { status: "too-many-tries", retryAfterMs };
      }
      const token = createSecret();
      const session: BrowserSession = {
        id: createId(),
        tokenHash: hashSecret(token),
        origin,
        host,
        browser,
        createdAt: now(),
        lastUsedAt: now(),
        cookieSentAt: now(),
      };
      const { used, codesEnded } = (await couldMatch(proof))
        ? await updateAccessState(folder, (state) => {
            const result = usePairing(state, proof, now());
            if (result.used) state.sessions.push(session);
            return result;
          })
        : { used: false, codesEnded: 0 };
      const kind = "link" in proof ? "link" : "code";
      if (used) {
        if (kind === "code") tries.clear(visitor);
        await recordAccess(
          folder,
          { event: "signed-in", session: session.id, browser, address: origin, with: kind },
          now(),
        );
        return { status: "signed-in", token, session };
      }
      if (codesEnded > 0) await recordAccess(folder, { event: "code-ended" }, now());
      if (kind === "link") {
        await recordTry({ event: "wrong-link", visitor });
        return { status: "wrong-link" };
      }
      const paused = tries.pausedFor(visitor, now()) > 0;
      await recordTry({ event: paused ? "too-many-tries" : "wrong-code", visitor });
      return paused
        ? { status: "too-many-tries", retryAfterMs: TRIES_PAUSE_MS }
        : { status: "wrong-code" };
    },

    async sessionFor(token, host) {
      const { sessions } = await currentState();
      const session = sessions.filter(({ tokenHash }) => secretMatches(token, tokenHash))[0];
      if (!session || session.host !== host) return null;
      return usedRecently(lastUse(session), now()) ? session : null;
    },

    use(session) {
      // Count activity immediately without rewriting the file on every request.
      uses.set(session.id, now());
      const renewCookie =
        !renewed.has(session.id) && now() - session.cookieSentAt > RENEW_COOKIE_AFTER_MS;
      if (renewCookie) renewed.add(session.id);
      if (renewCookie || now() - session.lastUsedAt > SAVE_USE_AFTER_MS) saveUsesSoon();
      return { renewCookie };
    },

    async signedInIds() {
      const { sessions } = await currentState();
      const signedIn = sessions.filter((session) => usedRecently(lastUse(session), now()));
      return new Set(signedIn.map(({ id }) => id));
    },

    isProgramKey: (given) => isProgramKey(folder, given),
    proveProgramKey: (challenge) => proveProgramKey(folder, challenge),
    async saveUses() {
      await saving;
      await saveUses();
    },
  };
}
