import { AsyncLocalStorage } from "node:async_hooks";
import { realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  fileErrorCode,
  isMissingPathError,
  plainFileErrorReason,
} from "../filesystem/file-errors.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { currentProcessIdentity, isProcessRunning } from "../filesystem/process-liveness.js";
import { removeOrKeepTrying, takeProcessLock } from "../filesystem/process-lock.js";
import { createId } from "../utils/id.js";
import { ensureCatalogLocation } from "./catalog-location.js";
import { ensureUntrackedDirectory } from "./catalog-state.js";
import { cleanNestTurn, nestTurnAffects, nestTurnWaits } from "./nest-turn-rule.js";
import {
  CHANGES_RELATIVE_DIR,
  nestChangesPath,
  readTickets,
  removeTicket,
  startTicket,
  writeTicket,
  type KnownTickets,
  type Ticket,
} from "./nest-turn-tickets.js";
import type { HeldNestTurn, NestTurn, NestTurnOptions, NestTurnSource } from "./nest-turn-types.js";

/**
 * The action never started. `cause` is the original error and `code` is its file error code, if any.
 */
export class NestTurnError extends Error {
  readonly code: string | undefined;

  constructor(nestRoot: string, cause: unknown) {
    super(
      `Unable to start a change in Nest \`${nestRoot}\`: ${plainFileErrorReason(cause)} in \`${CHANGES_RELATIVE_DIR}\`.`,
      { cause },
    );
    this.name = "NestTurnError";
    this.code = fileErrorCode(cause);
  }
}

const LOOK_MS = 50;
const SLOW_LOOK_MS = 250;
const SLOW_AFTER_MS = 3000;

/** A ticket from this process is stale if its ID is missing here. */
const live = new Set<string>();

type Asked = {
  id: string;
  turnNow: () => NestTurn;
  options: NestTurnOptions;
  ticket: Ticket | null;
  ended: boolean;
  start: () => void;
  fail: (error: unknown) => void;
};

/** One loop per Nest checks all waiting requests from this process in arrival order. */
class NestDesk {
  readonly #nestRoot: string;
  readonly #folder: string;
  readonly #onEmpty: () => void;
  readonly #known: KnownTickets = new Map();
  #asked: Asked[] = [];
  #looking = false;
  /** Defer cancellation only for this batch. The writer won't see requests that arrive later. */
  #changing: readonly Asked[] = [];
  #lockWait: AbortController | undefined;
  #woken = false;
  #wakeUp: (() => void) | undefined;

  constructor(nestRoot: string, onEmpty: () => void) {
    this.#nestRoot = nestRoot;
    this.#folder = nestChangesPath(nestRoot);
    this.#onEmpty = onEmpty;
  }

  ask(turnNow: () => NestTurn, options: NestTurnOptions): Promise<HeldNestTurn> {
    const { signal } = options;
    return new Promise((resolvePromise, reject) => {
      if (signal?.aborted) {
        reject(signal.reason);
        return;
      }
      const onAbort = () => this.#end(asked);
      const asked: Asked = {
        id: createId(),
        turnNow,
        options,
        ticket: null,
        ended: false,
        start: () => {
          signal?.removeEventListener("abort", onAbort);
          resolvePromise(this.#held(asked, asked.ticket?.turn ?? turnNow()));
        },
        fail: (error) => {
          signal?.removeEventListener("abort", onAbort);
          reject(error);
        },
      };
      signal?.addEventListener("abort", onAbort);
      this.#asked.push(asked);
      if (this.#looking) this.wake();
      else void this.#look();
    });
  }

  wake(): void {
    this.#woken = true;
    this.#wakeUp?.();
  }

  #held({ id, ticket }: Asked, turn: NestTurn): HeldNestTurn {
    let released: Promise<void> | undefined;
    return {
      turn,
      release: () => {
        released ??= (async () => {
          if (ticket) await removeOrKeepTrying(() => removeTicket(this.#folder, ticket));
          // This process can reclaim the ticket even if a background retry is still pending.
          live.delete(id);
          desks.get(this.#nestRoot)?.wake();
        })();
        return released;
      },
    };
  }

  #end(asked: Asked): void {
    asked.ended = true;
    this.#asked = this.#asked.filter((other) => other !== asked);
    if (this.#asked.length === 0) this.#lockWait?.abort();
    if (!this.#changing.includes(asked)) void this.#takeOut(asked, asked.options.signal?.reason);
    this.wake();
  }

  /** Try to remove the ticket before rejecting the request. */
  async #takeOut(asked: Asked, error: unknown): Promise<void> {
    const { ticket } = asked;
    if (ticket) await removeOrKeepTrying(() => removeTicket(this.#folder, ticket));
    live.delete(asked.id);
    asked.fail(error);
    desks.get(this.#nestRoot)?.wake();
  }

  async #look(): Promise<void> {
    this.#looking = true;
    let quietSince = Date.now();
    while (this.#asked.length > 0) {
      this.#woken = false;
      try {
        if (this.#asked.some(({ ticket }) => ticket === null) || (await this.#mayMove())) {
          if (await this.#move()) quietSince = Date.now();
        }
      } catch (error) {
        await this.#giveUp(new NestTurnError(this.#nestRoot, error));
      }
      if (this.#asked.length > 0) {
        await this.#rest(Date.now() - quietSince < SLOW_AFTER_MS ? LOOK_MS : SLOW_LOOK_MS);
      }
    }
    this.#looking = false;
    this.#onEmpty();
  }

  /**
   * Rejecting a request lets the API run it locally. Keep it waiting if its ticket
   * still shows a conflict with another live change.
   */
  async #giveUp(reason: NestTurnError): Promise<void> {
    const asked = [...this.#asked];
    const blocked = await this.#blocked().catch(() => new Set<string>());
    const failed = asked.filter((one) => this.#asked.includes(one) && !blocked.has(one.id));
    this.#asked = this.#asked.filter((one) => !failed.includes(one));
    await Promise.all(failed.map((one) => this.#takeOut(one, reason)));
  }

  /** Ignore abandoned tickets even when we can't take the lock to remove them. */
  async #blocked(): Promise<Set<string>> {
    const mine = new Set(this.#asked.map(({ id }) => id));
    const held: Ticket[] = [];
    for (const ticket of await this.#tickets(this.#asked)) {
      if (mine.has(ticket.id) || !(await isLeftover(ticket))) held.push(ticket);
    }
    const blocked = new Set<string>();
    for (const [{ id }, ahead] of nestTurnWaits(held)) if (ahead && mine.has(id)) blocked.add(id);
    return blocked;
  }

  async #rest(ms: number): Promise<void> {
    if (this.#woken) return;
    await new Promise<void>((done) => {
      const timer = setTimeout(done, ms);
      this.#wakeUp = () => {
        clearTimeout(timer);
        done();
      };
    });
    this.#wakeUp = undefined;
  }

  /** Check local requests against their current paths even before we update their tickets. */
  async #tickets(asked: readonly Asked[]): Promise<Ticket[]> {
    const tickets = await readTickets(this.#folder, this.#known);
    const now = new Map(asked.map(({ id, turnNow }) => [id, turnNow()]));
    return tickets.map((ticket) => ({ ...ticket, turn: now.get(ticket.id) ?? ticket.turn }));
  }

  /** Check whether we need the lock to start a change or update or reclaim a ticket. */
  async #mayMove(): Promise<boolean> {
    const tickets = await this.#tickets(this.#asked);
    const mine = new Set(this.#asked.map(({ id }) => id));
    if (tickets.filter(({ id }) => mine.has(id)).length < mine.size) return true;
    if (this.#asked.some(({ ticket, turnNow }) => !ticket || !sameTurn(ticket.turn, turnNow()))) {
      return true;
    }
    for (const [ticket, ahead] of nestTurnWaits(tickets)) {
      if (!mine.has(ticket.id)) continue;
      if (!ahead || (await isLeftover(ahead))) return true;
    }
    return false;
  }

  /** Return true if we marked any changes as running. */
  async #move(): Promise<boolean> {
    const lockWait = new AbortController();
    this.#lockWait = lockWait;
    const fs = nodeFileSystem;
    let release: (() => Promise<void>) | null;
    try {
      release = await takeProcessLock(join(this.#folder, "lock.json"), {
        fs,
        signal: lockWait.signal,
        beforeTry: async () => {
          // Creating the ticket folder first would prevent the old catalog from moving.
          if ((await ensureCatalogLocation(this.#nestRoot, fs)) === "busy") return "busy";
          await ensureUntrackedDirectory(fs, this.#nestRoot, CHANGES_RELATIVE_DIR);
          return "ready";
        },
      });
    } catch (error) {
      if (lockWait.signal.aborted) return false;
      throw error;
    }
    const here = [...this.#asked];
    this.#changing = here;
    const starting = new Set<Asked>();
    try {
      await this.#settle(here, starting);
    } finally {
      await release?.();
      this.#changing = [];
      for (const asked of here) {
        if (asked.ended) void this.#takeOut(asked, asked.options.signal?.reason);
        else if (starting.has(asked)) asked.start();
      }
      this.#asked = this.#asked.filter((asked) => !starting.has(asked));
    }
    return starting.size > 0;
  }

  /** Hold the lock until every change in `starting` has a running ticket. */
  async #settle(here: Asked[], starting: Set<Asked>): Promise<void> {
    let tickets = await this.#tickets(here);
    let number = tickets.at(-1)?.number ?? 0;
    const holder = await currentProcessIdentity();
    const mine = new Map<string, Asked>();
    const unwritten = new Set<string>();
    /** Keep the old filenames until the new versions are on disk. */
    const outdated = new Map<string, Ticket>();
    for (const asked of here) {
      mine.set(asked.id, asked);
      // Restore waiting tickets deleted outside this process.
      const written = tickets.find(({ id }) => id === asked.id);
      if (written) {
        if (asked.ticket && !sameTurn(asked.ticket.turn, written.turn)) {
          outdated.set(asked.id, { ...written });
          written.version += 1;
        }
        continue;
      }
      number += 1;
      const { id } = asked;
      const turn = asked.turnNow();
      const what = asked.options.what;
      const isHeld = async () => true;
      tickets.push({ id, number, version: 0, running: false, turn, what, holder, isHeld });
      unwritten.add(id);
      live.add(id);
    }

    let waits = nestTurnWaits(tickets);
    for (let leftover = await findLeftover(waits, mine); leftover;) {
      const { id } = leftover;
      await removeTicket(this.#folder, leftover);
      tickets = tickets.filter((ticket) => ticket.id !== id);
      waits = nestTurnWaits(tickets);
      leftover = await findLeftover(waits, mine);
    }

    for (const [ticket, ahead] of waits) {
      const asked = mine.get(ticket.id);
      if (!asked || asked.ended) continue;
      const running = { ...ticket, running: true };
      if (unwritten.has(ticket.id)) {
        try {
          await writeTicket(this.#folder, ahead ? ticket : running);
        } catch (error) {
          live.delete(ticket.id);
          this.#asked = this.#asked.filter((other) => other !== asked);
          asked.fail(new NestTurnError(this.#nestRoot, error));
          // Recheck requests that were waiting for the failed change.
          this.#woken = true;
          continue;
        }
        asked.ticket = ahead ? ticket : running;
        if (ahead) {
          asked.options.onWait?.({ what: ahead.what, pid: ahead.holder?.pid ?? null });
          continue;
        }
      } else if (outdated.has(ticket.id)) {
        const old = outdated.get(ticket.id)!;
        await writeTicket(this.#folder, ahead ? ticket : running);
        asked.ticket = ahead ? ticket : running;
        await removeOrKeepTrying(() => removeTicket(this.#folder, old));
        if (ahead) continue;
      } else if (ahead) {
        continue;
      } else {
        await startTicket(this.#folder, ticket);
        asked.ticket = running;
      }
      starting.add(asked);
    }
  }
}

function sameTurn(one: NestTurn, other: NestTurn): boolean {
  return JSON.stringify(one) === JSON.stringify(other);
}

/** Only reclaim a stale ticket if it blocks one of our requests. */
async function findLeftover(
  waits: ReadonlyMap<Ticket, Ticket | null>,
  mine: ReadonlyMap<string, unknown>,
): Promise<Ticket | null> {
  for (const [ticket, ahead] of waits) {
    if (ahead && mine.has(ticket.id) && (await isLeftover(ahead))) return ahead;
  }
  return null;
}

async function isLeftover({ id, holder, isHeld }: Ticket): Promise<boolean> {
  const self = await currentProcessIdentity();
  if (holder?.pid === self.pid && holder.startedAt === self.startedAt) return !live.has(id);
  return !(await isHeld());
}

/**
 * The changes that hold an `alone` turn now, with the paths they gave, or null when they gave
 * none. Changes that still wait, and tickets left by a process that ended, don't count.
 */
export async function listRunningNestTurns(
  nestRoot: string,
): Promise<{ id: string; paths: readonly string[] | null }[]> {
  const tickets = await readTickets(nestChangesPath(nestRoot), new Map()).catch(
    (error: unknown) => {
      if (isMissingPathError(error)) return [];
      throw error;
    },
  );
  const running: { id: string; paths: readonly string[] | null }[] = [];
  for (const ticket of tickets) {
    if (!ticket.running || ticket.turn.kind !== "alone" || (await isLeftover(ticket))) continue;
    // The first `isHeld` only looks at the process ID, which another process can have by now.
    if (ticket.holder && !(await isProcessRunning(ticket.holder))) continue;
    running.push({ id: ticket.id, paths: ticket.turn.paths ?? null });
  }
  return running;
}

/** Keep a desk only while this process has requests waiting in that Nest. */
const desks = new Map<string, NestDesk>();

type Holding = { nests: readonly { nestRoot: string; turn: NestTurn }[]; active: boolean };
const holding = new AsyncLocalStorage<Holding>();

/**
 * A nested request could wait for itself. An upload can safely place files below its
 * destination because that leaves the receiving folder and its ancestors in place.
 */
function refuseSecondTurn(nestRoot: string, turn: NestTurn): void {
  const held = holding.getStore();
  if (!held?.active) return;
  const [first, ...others] = held.nests;
  const receiving = first?.turn;
  const places =
    receiving?.kind === "receive" &&
    others.length === 0 &&
    first?.nestRoot === nestRoot &&
    turn.kind === "alone" &&
    turn.paths?.every((path) => nestTurnAffects([receiving.folder], path));
  if (!places) throw new Error("Unable to start a change inside another one.");
}

/**
 * Hold a turn while another process does the work. Release it in `finally`. Prefer
 * `withNestTurn` for local work so Core can detect nested requests and release the turn.
 *
 * Only callers on this computer participate. Requests enter the queue in call order
 * within this process, but unrelated changes can start sooner.
 *
 * If the caller cancels the wait, the promise rejects with the signal's reason.
 * If a lock or ticket write fails, Core keeps waiting while it can see a live change
 * blocking an existing ticket. Otherwise it rejects with `NestTurnError` before work starts.
 */
export async function takeNestTurn(
  nestRoot: string,
  turn: NestTurnSource,
  options: NestTurnOptions,
): Promise<HeldNestTurn> {
  const root = resolve(nestRoot);
  const turnNow = () => cleanNestTurn(typeof turn === "function" ? turn() : turn);
  refuseSecondTurn(root, turnNow());
  let desk = desks.get(root);
  if (!desk) {
    desk = new NestDesk(root, () => desks.delete(root));
    desks.set(root, desk);
  }
  return desk.ask(turnNow, options);
}

/** Wrap the whole action. Only upload placement can request a nested turn. */
export async function withNestTurn<Result>(
  nestRoot: string,
  turn: NestTurnSource,
  options: NestTurnOptions,
  task: (turn: NestTurn) => Promise<Result>,
): Promise<Result> {
  const held = await takeNestTurn(nestRoot, turn, options);
  return runHolding([{ nestRoot, turn: held.turn }], [held], () => task(held.turn));
}

/**
 * Take one turn per Nest in a fixed order so transfers in opposite directions can't deadlock.
 */
export async function withNestTurns<Result>(
  nests: readonly { nestRoot: string; turn: NestTurn }[],
  options: NestTurnOptions,
  task: () => Promise<Result>,
): Promise<Result> {
  const real = await Promise.all(
    nests.map(async ({ nestRoot, turn }) => ({ nestRoot: await realpath(nestRoot), turn })),
  );
  if (new Set(real.map(({ nestRoot }) => nestRoot)).size < real.length) {
    throw new Error("Unable to take two turns in one Nest.");
  }
  real.sort((a, b) => (a.nestRoot < b.nestRoot ? -1 : 1));
  const held: HeldNestTurn[] = [];
  try {
    for (const { nestRoot, turn } of real) held.push(await takeNestTurn(nestRoot, turn, options));
  } catch (error) {
    await Promise.all(held.map((turn) => turn.release()));
    throw error;
  }
  return runHolding(real, held, task);
}

async function runHolding<Result>(
  nests: readonly { nestRoot: string; turn: NestTurn }[],
  held: readonly HeldNestTurn[],
  task: () => Promise<Result>,
): Promise<Result> {
  const mark: Holding = {
    nests: nests.map(({ nestRoot, turn }) => ({
      nestRoot: resolve(nestRoot),
      turn: cleanNestTurn(turn),
    })),
    active: true,
  };
  try {
    return await holding.run(mark, task);
  } finally {
    // Background work inherits this context but can request a turn once the task ends.
    mark.active = false;
    await Promise.all(held.map((turn) => turn.release()));
  }
}
