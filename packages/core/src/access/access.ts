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
import { createPairingFrom, usePairing, type NewPairing, type PairingProof } from "./pairing.js";
import { isProgramKey, proveProgramKey, readProgramKey } from "./program-key.js";

const DAY_MS = 24 * 60 * 60_000;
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
  devices(): Promise<SignedInDevice[]>;
  signOut(id: string): Promise<boolean>;
  setUnusedLimit(days: number | null): Promise<void>;
  /** Returns null if sign-out removed the requesting session first. */
  pair(madeBy: string): Promise<NewPairing | null>;
  pairingStatus(id: string): Promise<PairingStatus>;
  endPairing(id: string): Promise<void>;
  saveUses(): Promise<void>;
};

export type SignedInDevice = { id: string; browser: string; lastUsedAt: number };

export type PairingStatus =
  | { status: "waiting"; codeWorks: boolean }
  | { status: "ended" }
  | { status: "used"; browser: string };

const usedRecently = (lastUsedAt: number, now: number, limitMs: number | null) =>
  limitMs === null || now - lastUsedAt < limitMs;

/** Checks for an unexpired session on disk without extending its lifetime. */
export async function hasSignedInBrowser(
  folder: string,
  now: number = Date.now(),
): Promise<boolean> {
  const { state } = await readAccessState(folder);
  return state.sessions.some((session) =>
    usedRecently(session.lastUsedAt, now, state.unusedLimitMs),
  );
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

  let chosenLimit: { ms: number | null } | null = null;
  const limitIn = (state: AccessState) => (chosenLimit ? chosenLimit.ms : state.unusedLimitMs);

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
      state.unusedLimitMs = limitIn(state);
      state.sessions = state.sessions.filter(({ lastUsedAt }) =>
        usedRecently(lastUsedAt, now(), state.unusedLimitMs),
      );
    });
  }

  function saveUsesSoon(): void {
    saving ??= saveUses()
      .catch(() => undefined)
      .finally(() => {
        saving = null;
      });
  }

  async function signedIn(): Promise<BrowserSession[]> {
    const state = await currentState();
    return state.sessions.filter((session) =>
      usedRecently(lastUse(session), now(), limitIn(state)),
    );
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
            if (result.used) state.sessions.push({ ...session, pairing: result.used });
            return result;
          })
        : { used: null, codesEnded: 0 };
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
      const state = await currentState();
      const session = state.sessions.filter(({ tokenHash }) => secretMatches(token, tokenHash))[0];
      if (!session || session.host !== host) return null;
      return usedRecently(lastUse(session), now(), limitIn(state)) ? session : null;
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
      return new Set((await signedIn()).map(({ id }) => id));
    },

    isProgramKey: (given) => isProgramKey(folder, given),
    proveProgramKey: (challenge) => proveProgramKey(folder, challenge),

    async devices() {
      return (await signedIn())
        .map((session) => ({
          id: session.id,
          browser: session.browser,
          lastUsedAt: lastUse(session),
        }))
        .sort((a, b) => b.lastUsedAt - a.lastUsedAt);
    },

    async signOut(id) {
      const ended = await updateAccessState(folder, (state) => {
        const session = state.sessions.find((candidate) => candidate.id === id);
        state.sessions = state.sessions.filter((candidate) => candidate !== session);
        state.pairings = state.pairings.filter(({ madeBy }) => madeBy !== id);
        return session;
      });
      uses.delete(id);
      if (!ended) return false;
      await recordAccess(
        folder,
        { event: "signed-out", session: id, browser: ended.browser },
        now(),
      );
      return true;
    },

    async setUnusedLimit(days) {
      const ms = days === null ? null : days * DAY_MS;
      const ended =
        (await currentState()).unusedLimitMs === ms
          ? null
          : await updateAccessState(folder, (state) => {
              if (state.unusedLimitMs === ms) return null;
              const before = state.sessions.length;
              // A longer limit must never restore an expired session.
              for (const limit of [state.unusedLimitMs, ms]) {
                state.sessions = state.sessions.filter((session) =>
                  usedRecently(lastUse(session), now(), limit),
                );
              }
              state.unusedLimitMs = ms;
              return before - state.sessions.length;
            });
      chosenLimit = { ms };
      if (ended === null) return;
      await recordAccess(folder, { event: "sign-out-time-changed", days, ended }, now());
    },

    pair: (madeBy) => createPairingFrom(folder, madeBy, now()),

    async pairingStatus(id) {
      const { sessions, pairings } = await currentState();
      const session = sessions.find(({ pairing }) => pairing === id);
      if (session) return { status: "used", browser: session.browser };
      const waiting = pairings.find((pairing) => pairing.id === id && pairing.expiresAt > now());
      return waiting
        ? { status: "waiting", codeWorks: waiting.codeHash !== null }
        : { status: "ended" };
    },

    async endPairing(id) {
      await updateAccessState(folder, (state) => {
        state.pairings = state.pairings.filter((pairing) => pairing.id !== id);
      });
    },
    async saveUses() {
      await saving;
      await saveUses();
    },
  };
}
