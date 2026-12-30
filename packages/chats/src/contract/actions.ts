import type { ActionFacts } from "@nido/core/actions";

const CHATS = {
  feature: "chats",
  rights: [],
  runsIn: "main",
  reach: "folder",
  changes: false,
} as const;

const AGENTS = { ...CHATS, feature: "agents" } as const;

export const CHAT_ACTIONS = [
  { name: "chat list", ...CHATS },
  { name: "chat read", ...CHATS },
  { name: "chat search", ...CHATS },
  { name: "chat watch", ...CHATS },
  { name: "chat options", ...CHATS },
  // Checking a folder and starting a chat both accept paths outside the Nest.
  { name: "chat folder check", ...AGENTS, reach: "computer" },
  { name: "chat start", ...AGENTS, reach: "computer", changes: true },
  { name: "chat send", ...AGENTS, changes: true },
  { name: "chat undo send", ...AGENTS, changes: true },
  { name: "chat send now", ...AGENTS, changes: true },
  { name: "chat retry", ...AGENTS, changes: true },
  { name: "chat stop", ...AGENTS, changes: true },
  // Chats keeps pending uploads in its state folder.
  { name: "chat attach", ...AGENTS, changes: true },
  // Change the model or effort level for the next turn.
  { name: "chat change", ...AGENTS, changes: true },
  { name: "chat mode", ...AGENTS, changes: true },
  // `chat mode` changes the mode. `allowRiskyModes` also grants approval for this chat.
  {
    name: "chat mode approve",
    ...AGENTS,
    changes: true,
    personOnly: "This lets the agent use a mode where it stops asking for permission.",
  },
  {
    name: "chat answer",
    ...AGENTS,
    changes: true,
    personOnly: "An agent needs a person's permission before it can proceed.",
  },
  { name: "agent list", ...AGENTS },
  { name: "agent options", ...AGENTS },
  { name: "agent watch", ...AGENTS },
  { name: "favorite list", ...AGENTS },
  { name: "favorite change", ...AGENTS, changes: true },
  // All chats that use the same agent share its installation.
  { name: "agent install", ...AGENTS, reach: "computer", changes: true },
  { name: "agent install cancel", ...AGENTS, reach: "computer", changes: true },
  { name: "speech list", ...AGENTS },
  // Chats in the same Home share speech models.
  { name: "speech install", ...AGENTS, reach: "computer", changes: true },
  { name: "speech install cancel", ...AGENTS, reach: "computer", changes: true },
  { name: "speech use", ...AGENTS, reach: "home", changes: true },
  { name: "speech remove", ...AGENTS, reach: "computer", changes: true },
  { name: "speech dictate", ...AGENTS },
] as const satisfies readonly ActionFacts[];

export type ChatActionName = (typeof CHAT_ACTIONS)[number]["name"];
