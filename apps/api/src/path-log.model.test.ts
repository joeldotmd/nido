import { describe, expect, test } from "bun:test";
import { PathLog, PathLogError, type PathChange } from "./path-log.js";

/**
 * Give each item a hidden ID so the model can tell when a path reaches the wrong item. Randomly
 * create, rename, move, upload, trash, restore, and delete nested items. Include delayed move
 * plans, replacements, merges, partial failures, and API restarts. Read lists between changes,
 * during a partial copy, and while title saves repeatedly move pages. An action on an earlier row
 * must reach the original item or fail. An untouched item with a valid reading must remain
 * accessible.
 */

const RUNS = 1000;
const STEPS = 80;
const NAMES = ["untitled", "keep-me", "trip", "notes"];

/** Seed the random number generator so we can repeat a failing run. */
function random(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    chance: (p: number) => next() < p,
    pick<T>(items: readonly T[]): T | undefined {
      return items.length === 0 ? undefined : items[Math.floor(next() * items.length)];
    },
  };
}

type Item = { id: string; name: string; parent: string | null };
type Row = { id: string; path: string };
/**
 * Keep the rows, reading, and step for each list, plus the IDs of items changing at the time.
 */
type List = {
  rows: Row[];
  reading: string;
  step: number;
  start: string;
  count: number;
  changing: Set<string>;
};
/** A move plan and the reading we’ll use to check its paths when it runs. */
type Plan = {
  id: string;
  folder: string | null;
  name: string;
  replace: boolean;
  source: string;
  target: string;
  reading: string;
};
/** Track which items a change affected and when, so we can detect unnecessary refusals. */
type Touch = { step: number; ids: Set<string> };
type Trashed = { root: string; items: Item[] };

/** Track the actual Nest contents by ID. The path log sees only paths. */
function nest() {
  const items = new Map<string, Item>();
  let made = 0;
  const pathOf = (id: string): string => {
    const item = items.get(id)!;
    return item.parent === null ? item.name : `${pathOf(item.parent)}/${item.name}`;
  };
  const at = (path: string) => [...items.keys()].find((id) => pathOf(id) === path) ?? null;
  const childAt = (parent: string | null, name: string) =>
    [...items.values()].find((item) => item.parent === parent && item.name === name)?.id ?? null;
  const inside = (id: string, folder: string): boolean =>
    id === folder || (items.get(id)!.parent !== null && inside(items.get(id)!.parent!, folder));
  const subtree = (id: string) => [...items.keys()].filter((other) => inside(other, id));
  const freeName = (parent: string | null, name: string) => {
    let free = name;
    for (let n = 2; childAt(parent, free); n += 1) free = `${name} (${n})`;
    return free;
  };
  const remove = (id: string): Trashed => {
    const gone = subtree(id).map((other) => ({ ...items.get(other)! }));
    for (const item of gone) items.delete(item.id);
    return { root: id, items: gone };
  };
  return {
    items,
    pathOf,
    at,
    childAt,
    inside,
    subtree,
    freeName,
    remove,
    make(parent: string | null, name: string) {
      made += 1;
      const id = `i${made}`;
      items.set(id, { id, name, parent });
      return id;
    },
    rows: (): Row[] => [...items.keys()].map((id) => ({ id, path: pathOf(id) })),
  };
}

async function modelRun(run: number) {
  const rand = random(run + 1);
  const cap = rand.chance(0.3) ? 6 : 1000;
  const truth = nest();
  const trash: Trashed[] = [];
  const touches: Touch[] = [];
  const failures: string[] = [];
  const outcomes = { followed: 0, refused: 0 };
  let log = new PathLog({ cap });
  const lists: List[] = [];
  const plans: Plan[] = [];
  const pathIn = (folder: string | null, name: string) =>
    folder === null ? name : `${truth.pathOf(folder)}/${name}`;

  const keep = (rows: Row[], reading: string, step: number, changing = new Set<string>()) => {
    const count = Number(reading.slice(reading.lastIndexOf(".") + 1));
    lists.push({ rows, reading, step, start: log.start, count, changing });
  };
  const read = (step: number) => keep(truth.rows(), log.label("n"), step);

  /** Record the changes the API would log and track which items they affect. */
  const apply = async (step: number, changes: PathChange[], touched: string[]) => {
    await log.during("n", async () => {}, {
      after: () => {},
      changes: () => changes,
      failed: () => [],
    });
    if (touched.length > 0) touches.push({ step, ids: new Set(touched) });
  };

  /**
   * Return the item’s ID on success or null on failure. Flag a wrong or missing item, or a refusal
   * for an untouched item whose reading is still valid.
   */
  const follow = (step: number, list: List, row: Row): string | null => {
    let now: string;
    try {
      now = log.follow("n", row.path, list.reading);
    } catch (error) {
      if (!(error instanceof PathLogError)) throw error;
      outcomes.refused += 1;
      const current = log.label("n");
      const dropped = Math.max(0, Number(current.slice(current.lastIndexOf(".") + 1)) - cap);
      const untouched =
        !list.changing.has(row.id) &&
        !touches.some((touch) => touch.step > list.step && touch.ids.has(row.id));
      if (list.start === log.start && list.count >= dropped && untouched) {
        failures.push(`step ${step}: refused ${row.path} (${row.id}) with ${error.code}`);
      }
      return null;
    }
    const found = truth.at(now);
    if (found !== row.id) {
      failures.push(`step ${step}: ${row.path} (${row.id}) reached ${now} (${found ?? "nothing"})`);
      return null;
    }
    outcomes.followed += 1;
    return found;
  };

  /** Pick a row from an earlier list and resolve its path now. */
  const pickRow = (step: number): string | null => {
    // Favor the latest list, but sometimes act on an older row.
    const list = rand.chance(0.5) ? lists.at(-1) : rand.pick(lists);
    const row = list && rand.pick(list.rows);
    return list && row ? follow(step, list, row) : null;
  };

  /**
   * Model a move as one change that can finish, roll back, or require recovery. A list may show a
   * partial copy while the move runs. If the name chosen by “Keep both” is taken before the move
   * runs, Core rejects the move without changing anything.
   */
  const runMove = async (
    step: number,
    id: string,
    folder: string | null,
    name: string,
    replace: boolean,
  ) => {
    const item = truth.items.get(id)!;
    const from = truth.pathOf(id);
    const target = pathIn(folder, name);
    const occupant = truth.childAt(folder, name);
    if (occupant !== null && !replace) return;
    const source = truth.subtree(id);
    const theirs = occupant === null ? [] : truth.subtree(occupant);
    const end = rand.chance(0.8) ? "complete" : rand.chance(0.5) ? "rolled-back" : "required";
    const changes: PathChange[] = [];
    const touched: string[] = [];
    const land = () => {
      if (occupant !== null) {
        trash.push(truth.remove(occupant));
        changes.push({ kind: "gone", paths: [target] });
      }
      item.parent = folder;
      item.name = name;
    };
    await log.during(
      "n",
      async () => {
        if (rand.chance(0.6)) {
          // Read during the copy. If the target was free, the list can already show part of the
          // copy.
          const copied: Row[] =
            occupant === null
              ? source
                  .filter(() => rand.chance(0.5))
                  .map((other) => ({
                    id: other,
                    path: target + truth.pathOf(other).slice(from.length),
                  }))
              : [];
          const { value, label } = await log.read("n", async () => [...truth.rows(), ...copied]);
          keep(value, label, step, new Set([...source, ...theirs]));
        }
        if (end === "complete") {
          touched.push(...theirs);
          land();
          changes.push({ kind: "moved", from, to: target });
        } else if (end === "rolled-back") {
          touched.push(...theirs);
          changes.push({ kind: "gone", paths: [target] });
        } else {
          touched.push(...source, ...theirs);
          if (rand.chance(0.5)) land();
          changes.push({ kind: "unsure", paths: [from, target] });
        }
      },
      { after: () => {}, changes: () => changes, failed: () => [] },
    );
    if (touched.length > 0) touches.push({ step, ids: new Set(touched) });
  };

  /** A title save that moves the item to a free name, unless the item is gone by then. */
  const retitle = async (step: number, id: string) => {
    const item = truth.items.get(id);
    if (!item) return;
    const from = truth.pathOf(id);
    item.name = truth.freeName(item.parent, rand.pick(NAMES)!);
    await apply(step, [{ kind: "moved", from, to: truth.pathOf(id) }], []);
  };

  /** Resolve a folder from a list or use the Nest root. */
  const pickFolder = (step: number): string | null | undefined =>
    rand.chance(0.25) ? null : (pickRow(step) ?? undefined);

  read(0);
  for (let step = 1; step <= STEPS; step += 1) {
    const action = rand.pick([
      "create",
      "create",
      "retitle",
      "retitle",
      "move",
      "move",
      "trash",
      "delete",
      "restore",
      "plan",
      "plan",
      "run",
      "run",
      "upload",
      "upload",
      "read",
      "read",
      "read",
      "busy read",
    ] as const)!;
    if (rand.chance(0.02)) log = new PathLog({ cap });
    if (action === "read") read(step);
    else if (action === "busy read") {
      // Queue a title save on each attempt. On the final attempt, the save must wait so the rows
      // match the returned count.
      const queued: Promise<unknown>[] = [];
      const busy = log;
      // Fail a random attempt to simulate a disk error or a closed request.
      const failAt = rand.chance(0.3) ? rand.pick([1, 2, 3, 4, 5])! : 0;
      let tries = 0;
      const answer = await busy
        .read("n", async () => {
          tries += 1;
          const rows = truth.rows();
          const id = rand.pick([...truth.items.keys()]);
          if (id !== undefined) queued.push(busy.queue.run("n", () => retitle(step, id)));
          await new Promise((done) => setImmediate(done));
          if (tries === failAt) throw new Error("closed");
          return rows;
        })
        .catch((error: unknown) => {
          if (error instanceof Error && error.message === "closed") return null;
          throw error;
        });
      await Promise.all(queued);
      // Even if the read finished before it got a slot, the next queued task must run within 1s.
      const free = await Promise.race([
        busy.queue.run("n", async () => true),
        new Promise((done) => setTimeout(() => done(false), 1000)),
      ]);
      if (!free) failures.push(`step ${step}: the queue stayed blocked after a busy read`);
      if (answer) keep(answer.value, answer.label, step);
    } else if (action === "create") {
      const parent = pickFolder(step);
      if (parent === undefined) continue;
      const name = rand.pick(NAMES)!;
      if (!truth.childAt(parent, name)) truth.make(parent, name);
    } else if (action === "retitle") {
      const id = pickRow(step);
      if (id === null) continue;
      const item = truth.items.get(id)!;
      const name = rand.pick(NAMES)!;
      if (truth.childAt(item.parent, name)) continue;
      const from = truth.pathOf(id);
      const touched = truth.subtree(id);
      const interrupted = rand.chance(0.1);
      if (!interrupted || rand.chance(0.5)) item.name = name;
      await apply(
        step,
        interrupted
          ? [{ kind: "unsure", paths: [from] }]
          : [{ kind: "moved", from, to: truth.pathOf(id) }],
        interrupted ? touched : [],
      );
    } else if (action === "move" || action === "plan") {
      const id = pickRow(step);
      const folder = id === null ? undefined : pickFolder(step);
      if (id === null || folder === undefined) continue;
      const item = truth.items.get(id)!;
      if (folder === item.parent || (folder !== null && truth.inside(folder, id))) continue;
      const replace = truth.childAt(folder, item.name) !== null && rand.chance(0.5);
      const name = replace ? item.name : truth.freeName(folder, item.name);
      if (action === "move") await runMove(step, id, folder, name, replace);
      else {
        const [source, target] = [truth.pathOf(id), pathIn(folder, name)];
        plans.push({ id, folder, name, replace, source, target, reading: log.label("n") });
      }
    } else if (action === "run") {
      // Run an earlier plan only if both paths still resolve to the locations in the plan.
      const planned = rand.pick(plans);
      if (!planned) continue;
      plans.splice(plans.indexOf(planned), 1);
      const unchanged = (path: string) => {
        try {
          return log.follow("n", path, planned.reading) === path;
        } catch (error) {
          if (!(error instanceof PathLogError)) throw error;
          return false;
        }
      };
      if (!unchanged(planned.source) || !unchanged(planned.target)) continue;
      const parent = planned.target.includes("/")
        ? truth.at(planned.target.slice(0, planned.target.lastIndexOf("/")))
        : null;
      if (truth.at(planned.source) !== planned.id || parent !== planned.folder) {
        failures.push(`step ${step}: a planned Move of ${planned.source} ran on another item`);
        continue;
      }
      if (planned.folder !== null && truth.inside(planned.folder, planned.id)) continue;
      await runMove(step, planned.id, planned.folder, planned.name, planned.replace);
    } else if (action === "upload") {
      const parent = pickFolder(step);
      if (parent === undefined) continue;
      const name = rand.pick(NAMES)!;
      const occupant = truth.childAt(parent, name);
      const choice = rand.pick(["keep-both", "replace", "merge"] as const)!;
      if (occupant === null || choice === "keep-both") {
        truth.make(parent, truth.freeName(parent, name));
        continue;
      }
      const changes: PathChange[] = [];
      const touched: string[] = [];
      if (choice === "replace") {
        changes.push({ kind: "gone", paths: [truth.pathOf(occupant)] });
        touched.push(...truth.subtree(occupant));
        trash.push(truth.remove(occupant));
        truth.make(parent, name);
      } else {
        // Merge can replace some files and add others. If the upload stops partway, mark the failed
        // paths as uncertain.
        const gone: string[] = [];
        const unsure: string[] = [];
        for (const child of [...truth.items.values()].filter(
          (other) => other.parent === occupant,
        )) {
          if (!rand.chance(0.5)) continue;
          const path = truth.pathOf(child.id);
          touched.push(...truth.subtree(child.id));
          if (rand.chance(0.15)) {
            unsure.push(path);
            if (rand.chance(0.5)) trash.push(truth.remove(child.id));
            continue;
          }
          trash.push(truth.remove(child.id));
          truth.make(occupant, child.name);
          gone.push(path);
        }
        for (const added of NAMES) {
          if (rand.chance(0.2) && !truth.childAt(occupant, added)) truth.make(occupant, added);
        }
        if (gone.length > 0) changes.push({ kind: "gone", paths: gone });
        if (unsure.length > 0) changes.push({ kind: "unsure", paths: unsure });
      }
      await apply(step, changes, touched);
    } else if (action === "trash" || action === "delete") {
      const id = pickRow(step);
      if (id === null) continue;
      const path = truth.pathOf(id);
      const touched = truth.subtree(id);
      const removed = truth.remove(id);
      if (action === "trash") trash.push(removed);
      await apply(step, [{ kind: "gone", paths: [path] }], touched);
    } else {
      const entry = rand.pick(trash);
      if (!entry) continue;
      const root = entry.items.find((item) => item.id === entry.root)!;
      if (root.parent !== null && !truth.items.has(root.parent)) continue;
      const occupant = truth.childAt(root.parent, root.name);
      const changes: PathChange[] = [];
      const touched: string[] = [];
      let name = root.name;
      if (occupant && rand.chance(0.5)) {
        const path = truth.pathOf(occupant);
        // If a failed Replace restore may have displaced an unknown item, mark the whole Nest as
        // uncertain.
        if (rand.chance(0.05)) {
          await apply(step, [{ kind: "unsure", paths: ["."] }], [...truth.items.keys()]);
          continue;
        }
        touched.push(...truth.subtree(occupant));
        trash.push(truth.remove(occupant));
        changes.push({ kind: "gone", paths: [path] });
        // The error identifies the item sent to the trash. The item we tried to restore also stays
        // in the trash.
        if (rand.chance(0.1)) {
          await apply(step, changes, touched);
          continue;
        }
      } else if (occupant) name = truth.freeName(root.parent, root.name);
      trash.splice(trash.indexOf(entry), 1);
      for (const item of entry.items) truth.items.set(item.id, { ...item });
      truth.items.get(root.id)!.name = name;
      await apply(step, changes, touched);
    }
  }
  return { failures, outcomes };
}

describe("PathLog model", () => {
  test("every action reaches the item its row showed, or is refused", async () => {
    const failures: string[] = [];
    const total = { followed: 0, refused: 0 };
    for (let run = 0; run < RUNS; run += 1) {
      const result = await modelRun(run);
      total.followed += result.outcomes.followed;
      total.refused += result.outcomes.refused;
      failures.push(...result.failures.map((failure) => `run ${run}, ${failure}`));
    }
    expect(failures.slice(0, 10)).toEqual([]);
    // Require successful lookups as well as refusals so rejecting every request can’t pass the
    // test.
    expect(total.followed).toBeGreaterThan(total.refused);
    expect(total.refused).toBeGreaterThan(0);
  });
});
