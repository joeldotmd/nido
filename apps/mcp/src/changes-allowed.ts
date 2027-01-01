import type { ActionFacts } from "@nido/core/actions";

export type ConnectedApp = {
  id: string;
  name: string;
  /** The name in `nido mcp set`. */
  word: string;
  runsIn: "local" | "signed-in";
};

export type AskedForChanges =
  | { status: "asked"; link: string }
  | { status: "allowed" }
  | { status: "declined" }
  | { status: "no-address" }
  | { status: "not-connected" };

export type ChangesAllowed = {
  /** Check before each change, since the user can turn changes off during a session. */
  mayChange(id: string, action: Pick<ActionFacts, "rights">): Promise<boolean>;
  askForChanges(id: string): Promise<AskedForChanges>;
  /** Saves the answer that the user gave in the app. */
  setChanges(id: string, allowed: boolean): Promise<void>;
};

const DECLINED_FOR_MS = 60 * 60_000;
const answers = new Map<string, { allowed: boolean; at: number }>();

/**
 * This temporary store keeps answers in memory until `nido mcp` exits. Core's connected-app list
 * will replace it.
 */
export const changesAllowed: ChangesAllowed = {
  mayChange: async (id) => answers.get(id)?.allowed === true,
  askForChanges: async (id) => {
    const answer = answers.get(id);
    if (answer?.allowed) return { status: "allowed" };
    const declined = answer !== undefined && Date.now() - answer.at < DECLINED_FOR_MS;
    return { status: declined ? "declined" : "no-address" };
  },
  setChanges: async (id, allowed) => {
    answers.set(id, { allowed, at: Date.now() });
  },
};

export async function connectedApp(sentName: string): Promise<ConnectedApp | null> {
  const name = sentName.trim() || "Unnamed app";
  const word = name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return { id: word, name, word, runsIn: "local" };
}
