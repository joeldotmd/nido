import { isSourceLimitKey, type SourceLimitKey } from "@nido/core/setting-choices";
import type { SettingsSnapshot } from "@nido/core/settings-contract";
import { createContext, useContext, useReducer, useRef, type ReactNode } from "react";
import { saveErrorMessage, saveSettings } from "@/settings/settings-api";
import { useSettings } from "@/settings/settings-context";
import { settingsSaveBlock } from "@/settings/settings-status";
import {
  commitSourceLimit,
  otherLimit,
  type SourceLimitDrafts,
  type SourceLimitValues,
} from "./source-limit-pair";

type Problems = Partial<Record<SourceLimitKey, string>>;
type Saved = Partial<Record<SourceLimitKey, number>>;

/** The two Source mode limit fields' unsaved values and errors, which belong together. */
export type SourceLimitPair = {
  /** The limits in use: the settings', or what this page saved since that snapshot came. */
  values: SourceLimitValues | undefined;
  drafts: SourceLimitDrafts;
  problems: Problems;
  /** What the user typed in `key`'s field; its error goes until the field is left. */
  type(key: SourceLimitKey, text: string): void;
  /** Leaving `key`'s field, or Enter: checks the pair and saves it when it fits. */
  commit(key: SourceLimitKey): Promise<void>;
};

const SourceLimitPairContext = createContext<SourceLimitPair | null>(null);

type PairRefs = {
  page: string;
  snapshot: SettingsSnapshot | null;
  drafts: SourceLimitDrafts;
  problems: Problems;
  /**
   * Saved by this page but not yet in `since`, the snapshot in use when the save answered. The next
   * snapshot says what the file holds.
   */
  justSaved: { since: SettingsSnapshot; values: Saved } | null;
  /** The last commit; one made while a save is on its way waits for it. */
  queue: Promise<void>;
  /** The texts the save on its way carries, or null with none on its way. */
  sending: SourceLimitDrafts | null;
  /** The commits waiting for it, as `key:text`, so the same one isn't queued twice. */
  queued: Set<string>;
  /** Whether saving is blocked now (offline, or a broken settings.json). */
  blocked: boolean;
  /** The texts whose save failed, still in their fields: kept across pages, with their error. */
  failed: SourceLimitDrafts;
};

/** The limits in `snapshot`, with what this page saved that it doesn't show yet. */
function limitsOf(refs: Pick<PairRefs, "snapshot" | "justSaved">): SourceLimitValues | undefined {
  const { snapshot, justSaved } = refs;
  if (snapshot === null) return undefined;
  return {
    "source.warnAboveMB": snapshot.values["source.warnAboveMB"],
    "source.downloadOnlyAboveMB": snapshot.values["source.downloadOnlyAboveMB"],
    ...(justSaved?.since === snapshot ? justSaved.values : {}),
  };
}

const holds = (drafts: SourceLimitDrafts, sent: SourceLimitDrafts, key: string) =>
  isSourceLimitKey(key) && sent[key] !== undefined && drafts[key] === sent[key];

/** `drafts` split into the ones still holding the texts in `sent`, and the others. */
function bySent(drafts: SourceLimitDrafts, sent: SourceLimitDrafts) {
  const held: SourceLimitDrafts = {};
  const rest: SourceLimitDrafts = {};
  for (const [key, text] of Object.entries(drafts)) {
    if (!isSourceLimitKey(key)) continue;
    if (holds(drafts, sent, key)) held[key] = text;
    else rest[key] = text;
  }
  return { held, rest };
}

/**
 * A commit runs at once unless a save is on its way. Then it waits, and runs only if the field
 * still holds the text it was left with, so every check counts what the save before it wrote and
 * nothing typed since is saved. A commit for a text already on its way is dropped (Enter, then
 * leaving the field). A new `page` drops what wasn't saved, but not a save on its way.
 */
function useSourceLimitPairState(page: string): SourceLimitPair {
  const settings = useSettings();
  const { snapshot } = settings;
  const [, render] = useReducer((count: number) => count + 1, 0);
  const state = useRef<PairRefs>({
    page,
    snapshot,
    drafts: {},
    problems: {},
    justSaved: null,
    queue: Promise.resolve(),
    sending: null,
    queued: new Set(),
    blocked: false,
    failed: {},
  });
  // Read by a commit that runs after a network answer, so it must be the one being shown.
  state.current.snapshot = snapshot;
  state.current.blocked = settingsSaveBlock(settings) !== null;
  // A new page drops what wasn't saved, except what a save on its way carries and what failed to
  // save, so the failure still shows.
  if (state.current.page !== page) {
    const refs = state.current;
    const keep = { ...refs.failed, ...refs.sending };
    const { held } = bySent(refs.drafts, keep);
    const problems = Object.fromEntries(
      Object.entries(refs.problems).filter(
        ([key]) => isSourceLimitKey(key) && held[key] !== undefined,
      ),
    );
    Object.assign(refs, { page, drafts: held, problems });
  }

  const set = (change: Partial<Pick<PairRefs, "drafts" | "problems" | "justSaved">>) => {
    Object.assign(state.current, change);
    render();
  };

  async function run(key: SourceLimitKey, left: string) {
    const refs = state.current;
    const values = limitsOf(refs);
    const { drafts } = refs;
    // The user is typing in the field again, or it was saved meanwhile.
    if (!values || drafts[key] !== left) return;
    const result = commitSourceLimit(key, drafts, values);
    const { save } = result;
    const sent: SourceLimitDrafts = save
      ? Object.fromEntries(
          Object.keys(save).flatMap((name) =>
            isSourceLimitKey(name) && drafts[name] !== undefined ? [[name, drafts[name]]] : [],
          ),
        )
      : {};
    if (save && refs.blocked) {
      // Saving stopped while this waited: none of it was saved, as after a failed save, so each
      // field it carried says so.
      const message = "The setting couldn't be saved.";
      refs.failed = { ...refs.failed, ...sent };
      set({
        problems: {
          ...refs.problems,
          ...result.problems,
          ...Object.fromEntries(Object.keys(sent).map((name) => [name, message])),
        },
      });
      return;
    }
    if (!save) {
      // The other field wasn't resent, so it keeps an error it has, such as a failed save, unless
      // the check found a newer one or its value is already saved.
      const other = otherLimit(key);
      const problems: Problems = { ...result.problems };
      const kept = refs.problems[other];
      const stillUnsaved = drafts[other] !== undefined && Number(drafts[other]) !== values[other];
      if (problems[other] === undefined && kept !== undefined && stillUnsaved) {
        problems[other] = kept;
      }
      const { [key]: _saved, ...rest } = drafts;
      if (!result.problems[key]) {
        const { [key]: _done, ...failed } = refs.failed;
        refs.failed = failed;
      }
      set({ problems, drafts: result.problems[key] ? drafts : rest });
      return;
    }
    set({ problems: result.problems });
    refs.sending = sent;
    try {
      await saveSettings(save);
      const now = state.current;
      const remembered: Saved = {
        ...(now.justSaved?.since === now.snapshot ? now.justSaved.values : {}),
        ...save,
      };
      // What the snapshot shown now already holds needs no remembering.
      for (const name of Object.keys(save)) {
        if (isSourceLimitKey(name) && now.snapshot?.values[name] === save[name]) {
          delete remembered[name];
        }
      }
      now.failed = bySent(now.failed, sent).rest;
      set({
        justSaved: now.snapshot === null ? null : { since: now.snapshot, values: remembered },
        // What was saved shows from now on; anything typed since stays.
        drafts: bySent(now.drafts, sent).rest,
      });
    } catch (error) {
      const message = saveErrorMessage(error);
      const now = state.current;
      // Each field still holding what was sent says it wasn't saved; one typed in since doesn't.
      const { held } = bySent(now.drafts, sent);
      now.failed = { ...now.failed, ...held };
      set({
        problems: {
          ...now.problems,
          ...Object.fromEntries(Object.keys(held).map((name) => [name, message])),
        },
      });
    } finally {
      refs.sending = null;
    }
  }

  const refs = state.current;
  return {
    values: limitsOf(refs),
    drafts: refs.drafts,
    problems: refs.problems,
    type(key, text) {
      const { [key]: _gone, ...rest } = state.current.problems;
      const { [key]: _retyped, ...failed } = state.current.failed;
      state.current.failed = failed;
      set({ drafts: { ...state.current.drafts, [key]: text }, problems: rest });
    },
    commit(key) {
      const current = state.current;
      const left = current.drafts[key];
      if (left === undefined) return Promise.resolve();
      const id = `${key}:${left}`;
      // A commit that fails unexpectedly mustn't stop the ones after it.
      if (current.sending === null) {
        current.queue = run(key, left).catch(() => undefined);
      } else if (current.sending[key] !== left && !current.queued.has(id)) {
        current.queued.add(id);
        current.queue = current.queue
          .then(() => {
            current.queued.delete(id);
            return run(key, left);
          })
          .catch(() => undefined);
      }
      return current.queue;
    },
  };
}

/** Shares one pair state between the two limit fields inside, as on the Editor page. */
export function SourceLimitPairProvider({
  page = "",
  children,
}: {
  /** The Settings page shown; a new one drops what wasn't saved. */
  page?: string;
  children: ReactNode;
}) {
  return (
    <SourceLimitPairContext value={useSourceLimitPairState(page)}>
      {children}
    </SourceLimitPairContext>
  );
}

/** The pair state the limit fields share, or null outside a `SourceLimitPairProvider`. */
export function useSourceLimitPair(): SourceLimitPair | null {
  return useContext(SourceLimitPairContext);
}
