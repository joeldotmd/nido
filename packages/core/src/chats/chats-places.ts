import { join } from "node:path";
import { nidoStateFolder, type StateFolderOptions } from "../daemon/daemon-places.js";

/**
 * Keep machine-specific state outside the Home because synced copies could expose secrets in tool
 * output. Uses the monitor's Home key and returns null if no state folder is available.
 */
export function chatsStateFolder(
  homePath: string,
  options: StateFolderOptions = {},
): string | null {
  return nidoStateFolder("chats", homePath, options);
}

export type ChatsThreadPlaces = {
  folder: string;
  /** Sessions, sync markers, mode, folders, rules, queue and draft. */
  state: string;
  /** Step details: each tool call's request and response, and thinking. */
  steps: string;
  /** The running turn's live events, for reconnects and crashes. */
  events: string;
  /** Measured row heights. */
  heights: string;
};

/** The layout inside one Home's Chats state folder. Each name given becomes one folder or file. */
export type ChatsStatePlaces = {
  /** The Chats service's lock, health file and socket. */
  service: string;
  /** The set-up agents and their version choice. */
  agents: string;
  /** The last read of the agent registry. */
  registry: string;
  /** Sessions imported by themselves and not opened yet. */
  import: string;
  /** Recent combinations of agent, model, and effort for this Home. */
  recent: string;
  /** Favorite combinations of agent, model, and effort for this Home. */
  favorites: string;
  /** The agent's saved models and the known effort levels for each. */
  agentOptions: (agentId: string) => string;
  /** The adapter installed for one agent and version. */
  agentVersion: (agentId: string, version: string) => string;
  /** Private folder where Bun starts adapters without loading settings from the chat's folder. */
  agentStart: string;
  /** Files uploaded for messages that aren't sent yet. */
  uploads: string;
  /** Paths for speech models, the shared runtime, and the active model selection. */
  speech: {
    folder: string;
    state: string;
    model: (modelId: string) => string;
    runtime: (version: string) => string;
  };
  /** One folder's hidden Git database for checkpoints, with its `folder.json`. */
  checkpoints: (folderKey: string) => string;
  /** One folder's rules and worktree setup. */
  folderRules: (folderKey: string) => string;
  /** One Nest's list and turn index, rebuilt from its transcripts. */
  nestIndex: (nestId: string) => string;
  thread: (nestId: string, conversationId: string) => ChatsThreadPlaces;
};

/**
 * Pass the folder from `chatsStateFolder`. Each ID becomes one folder or file name. An ID that is
 * empty, `.` or `..`, or holds a slash, a backslash or NUL throws, so it can't reach outside its
 * place.
 */
export function chatsStatePlaces(folder: string): ChatsStatePlaces {
  const nest = (nestId: string) => join(folder, "nests", segment(nestId, "Nest ID"));
  return {
    service: join(folder, "service"),
    agents: join(folder, "agents", "agents.json"),
    registry: join(folder, "agents", "registry.json"),
    import: join(folder, "import"),
    recent: join(folder, "recent.json"),
    favorites: join(folder, "favorites.json"),
    agentOptions: (agentId) => join(folder, "agents", segment(agentId, "agent ID"), "options.json"),
    agentVersion: (agentId, version) =>
      join(folder, "agents", segment(agentId, "agent ID"), segment(version, "agent version")),
    agentStart: join(folder, "agent-start"),
    uploads: join(folder, "uploads"),
    speech: {
      folder: join(folder, "speech"),
      state: join(folder, "speech", "state.json"),
      model: (modelId) => join(folder, "speech", "models", segment(modelId, "speech model ID")),
      runtime: (version) =>
        join(folder, "speech", "runtime", segment(version, "speech runtime version")),
    },
    checkpoints: (folderKey) => join(folder, "checkpoints", segment(folderKey, "folder key")),
    folderRules: (folderKey) => join(folder, "folders", `${segment(folderKey, "folder key")}.json`),
    nestIndex: (nestId) => join(nest(nestId), "index.sqlite"),
    thread: (nestId, conversationId) => {
      const thread = join(nest(nestId), "threads", segment(conversationId, "conversation ID"));
      return {
        folder: thread,
        state: join(thread, "state.json"),
        steps: join(thread, "steps.jsonl"),
        events: join(thread, "events.jsonl"),
        heights: join(thread, "heights.json"),
      };
    },
  };
}

function segment(value: string, name: string): string {
  if (value === "" || value === "." || value === ".." || /[/\\\0]/.test(value)) {
    throw new Error(`Unable to use ${JSON.stringify(value)} as a ${name} in a Chats state path.`);
  }
  return value;
}
