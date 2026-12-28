import { join, posix } from "node:path";
import { z } from "zod";
import { renameReplacing } from "../filesystem/atomic-write.js";
import { computerMark } from "../filesystem/computer-mark.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { currentProcessIdentity, type ProcessIdentity } from "../filesystem/process-liveness.js";
import { holderWatch, retryWhileInUse } from "../filesystem/process-lock.js";
import { readRecordText } from "../filesystem/regular-file.js";
import { CATALOG_RELATIVE_DIR } from "./catalog-location.js";
import { cleanNestTurn, type QueuedNestTurn } from "./nest-turn-rule.js";
import { CHANGE_WORDS, type ChangeWord, type NestTurn } from "./nest-turn-types.js";

export const CHANGES_RELATIVE_DIR = posix.join(CATALOG_RELATIVE_DIR, "changes");

/** Each running or waiting change that requests a turn has a ticket here. */
export function nestChangesPath(nestRoot: string): string {
  return join(nestRoot, CHANGES_RELATIVE_DIR);
}

/**
 * Renaming a ticket marks it as running. When paths change, Core writes a new version
 * with the same queue number so the change keeps its place.
 */
const TICKET_NAME =
  /^(\d{12})-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\.(\d+))?\.(waiting|running)\.json$/u;

const MAX_TICKET_BYTES = 1024 * 1024;

/** Give the writer time to finish before treating an unreadable ticket as stale. */
const TICKET_WRITE_MS = 2000;

const TurnSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("alone"), paths: z.array(z.string()).optional() }),
  z.object({ kind: z.literal("together") }),
  z.object({ kind: z.literal("receive"), folder: z.string() }),
]);

const TicketSchema = z.object({
  version: z.number().int().positive(),
  computer: z.string(),
  pid: z.number().int().positive().max(0x7fffffff),
  processStartedAt: z.string().nullable(),
  // Hide unknown labels and treat unknown turn kinds as exclusive.
  what: z.enum(CHANGE_WORDS).nullable().catch(null),
  turn: TurnSchema.catch({ kind: "alone" }),
});

export type Ticket = QueuedNestTurn & {
  id: string;
  number: number;
  /** The original ticket has version zero and no version suffix. */
  version: number;
  what: ChangeWord | null;
  /** Null when the ticket can't be read. */
  holder: ProcessIdentity | null;
  /** Whether a running process still holds it, or may still be writing it. */
  isHeld: () => Promise<boolean>;
};

type TicketContent = Omit<Ticket, "number" | "version" | "running">;

/** Cache immutable ticket contents by ID and version. A null entry belongs to another computer. */
export type KnownTickets = Map<string, TicketContent | null>;

function ticketPath(
  folder: string,
  ticket: Pick<Ticket, "id" | "number" | "version" | "running">,
): string {
  const number = String(ticket.number).padStart(12, "0");
  const version = ticket.version === 0 ? "" : `.${ticket.version}`;
  const state = ticket.running ? "running" : "waiting";
  return join(folder, `${number}-${ticket.id}${version}.${state}.json`);
}

/** Skip other computers' tickets because we can't check their processes here. */
export async function readTickets(folder: string, known: KnownTickets): Promise<Ticket[]> {
  const tickets = new Map<string, Ticket>();
  const present = new Set<string>();
  // Both versions can remain on disk if removing the old one fails.
  const add = (ticket: Ticket) => {
    const other = tickets.get(ticket.id);
    if (!other || other.version < ticket.version) tickets.set(ticket.id, ticket);
  };
  for (const name of (await nodeFileSystem.readdir(folder)).sort()) {
    const [, number, id, changes, state] = TICKET_NAME.exec(name) ?? [];
    if (number === undefined || id === undefined) continue;
    const version = Number(changes ?? 0);
    const place = { number: Number(number), version, running: state === "running" };
    const key = `${id}.${version}`;
    present.add(key);
    let content = known.get(key);
    if (content === undefined) {
      const read = await readTicket(join(folder, name), id);
      if (read === "gone") continue;
      if (read === "unreadable" || read === "being-written") {
        const isHeld = async () => read === "being-written";
        const turn = { kind: "alone" } as const;
        add({ id, ...place, what: null, holder: null, turn, isHeld });
        continue;
      }
      content = read;
      known.set(key, content);
    }
    if (content) add({ ...content, ...place });
  }
  for (const key of known.keys()) if (!present.has(key)) known.delete(key);
  return [...tickets.values()];
}

async function readTicket(
  path: string,
  id: string,
): Promise<TicketContent | null | "gone" | "unreadable" | "being-written"> {
  const details = await nodeFileSystem.describe(path);
  // Ignore folders and links even if their names match the ticket pattern.
  if (details?.kind !== "file") return "gone";
  try {
    if (Number(details.size) > MAX_TICKET_BYTES) return "unreadable";
    const text = await retryWhileInUse(() => readRecordText(nodeFileSystem, path));
    if (text === null) return "gone";
    const ticket = TicketSchema.parse(JSON.parse(text));
    if (ticket.computer !== (await computerMark())) return null;
    const holder = { pid: ticket.pid, startedAt: ticket.processStartedAt };
    return {
      id,
      what: ticket.what,
      turn: cleanNestTurn(ticket.turn),
      holder,
      isHeld: holderWatch(holder),
    };
  } catch {
    if (!(await nodeFileSystem.stat(path))) return "gone";
    // Clock skew can put an old ticket's timestamp far in the future.
    const age = Math.abs(Date.now() - (details.mtimeMs ?? 0));
    return age <= TICKET_WRITE_MS ? "being-written" : "unreadable";
  }
}

/** If the write fails, try to remove the partial ticket. */
export async function writeTicket(folder: string, ticket: Ticket): Promise<void> {
  const { pid, startedAt } = await currentProcessIdentity();
  const computer = await computerMark();
  const text = (turn: NestTurn) =>
    `${JSON.stringify({ version: 1, computer, pid, processStartedAt: startedAt, what: ticket.what, turn })}\n`;
  let content = text(ticket.turn);
  // If the paths won't fit, block all uploads to avoid missing a conflict.
  if (Buffer.byteLength(content) > MAX_TICKET_BYTES) content = text({ kind: "alone" });
  const path = ticketPath(folder, ticket);
  try {
    await nodeFileSystem.writeTextExclusive(path, content);
  } catch (error) {
    await nodeFileSystem.remove(path).catch(() => undefined);
    throw error;
  }
}

export async function startTicket(folder: string, ticket: Ticket): Promise<void> {
  const from = ticketPath(folder, ticket);
  await renameReplacing(nodeFileSystem, from, ticketPath(folder, { ...ticket, running: true }));
}

/** A ticket that's already gone counts as removed. */
export async function removeTicket(folder: string, ticket: Ticket): Promise<void> {
  await retryWhileInUse(() => nodeFileSystem.remove(ticketPath(folder, ticket)));
}
