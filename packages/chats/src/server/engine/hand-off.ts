import { realpath } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { AgentStep, PromptPart } from "../acp/driver";
import { isInside } from "../permissions/paths";
import type { AgentSessionState } from "../thread-state/state";
import type { TranscriptRow } from "../transcript/format";

// For an agent with no session in the chat, the first prompt links the transcript and asks the
// agent to read it before replying. Chats doesn't send the history. An agent may ask permission to
// read outside its working folder, so Chats treats the transcript folder as "Read only" without
// passing it to the agent. Reads there bypass the dock.

/** The sentence before the message that asks the agent to read the transcript first. */
export const handOffSentence =
  "This chat's earlier messages are in the linked file. Read it first, then answer the message below.";

/** The event line the hand-off adds to the turn. */
export function handOffEvent(agentName: string): string {
  return `${agentName} was asked to read the transcript first.`;
}

/** Whether `row` is the hand-off's event line for `agentName`: Chats' own row, not a reply. */
export function isHandOffRow(row: TranscriptRow, agentName: string): boolean {
  return row.kind === "event" && row.text === handOffEvent(agentName);
}

/**
 * Whether turn `turnId` hands the chat off: its session is new and has seen no turn of the chat,
 * and the transcript has turns before this one. A chat's first message has nothing to read.
 */
export function handsOff(
  turns: readonly { record: { id: string } }[],
  turnId: string,
  how: "resumed" | "loaded" | "new",
  session: Pick<AgentSessionState, "syncedThrough"> | undefined,
): boolean {
  if (how !== "new" || (session?.syncedThrough ?? null) !== null) return false;
  return turns.some(({ record }) => record.id !== turnId);
}

/** The first prompt of a hand-off: the link to the transcript, then the sentence and the message. */
export function handOffPrompt(message: string, transcript: string): PromptPart[] {
  return [
    {
      type: "resource_link",
      uri: pathToFileURL(transcript).href,
      name: path.basename(transcript),
      mimeType: "text/markdown",
    },
    { type: "text", text: message ? `${handOffSentence}\n\n${message}` : handOffSentence },
  ];
}

/**
 * Whether `step` reads files and nothing else, and every file it names is inside `folder`. Links
 * are followed first, so a link in the folder to a file elsewhere doesn't count. A file that
 * doesn't exist doesn't count either.
 */
export async function readsOnlyInside(step: AgentStep, folder: string): Promise<boolean> {
  if (step.kind !== "read" || step.locations.length === 0) return false;
  try {
    const real = await realpath(folder);
    for (const { path: file } of step.locations) {
      if (!path.isAbsolute(file) || !isInside(real, await realpath(file))) return false;
    }
    return true;
  } catch {
    return false;
  }
}
