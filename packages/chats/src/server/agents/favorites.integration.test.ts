import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chatsStatePlaces } from "@nido/core";
import { ChatsLimits, type RecentChoice } from "../../contract";
import { Favorites } from "./favorites";

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "nido-chats-favorites-"));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

const open = (agents = ["one", "two"]) => new Favorites(folder, (id) => agents.includes(id));
const favorite = (model: string, agent = "one"): RecentChoice => ({ agent, model, effort: "high" });

test("saves concurrent additions in order without duplicates", async () => {
  const favorites = open();
  const sent: unknown[] = [];
  const unfollow = favorites.follow((answer) => sent.push(answer));
  expect(await favorites.answer()).toEqual({ favorites: [] });
  await Promise.all([
    favorites.change({ choice: favorite("a"), saved: true }),
    favorites.change({ choice: favorite("b"), saved: true }),
    favorites.change({ choice: favorite("a"), saved: true }),
  ]);
  const both = { favorites: [favorite("a"), favorite("b")] };
  expect(await open().answer()).toEqual(both);
  expect(sent).toEqual([{ favorites: [favorite("a")] }, both]);
  unfollow();
  await favorites.change({ choice: favorite("a"), saved: false });
  await favorites.change({ choice: favorite("a"), saved: false });
  expect(await open().answer()).toEqual({ favorites: [favorite("b")] });
  expect(sent).toHaveLength(2);
});

test("rejects new favorites for unknown agents and lets you remove saved ones", async () => {
  await open().change({ choice: favorite("a", "two"), saved: true });
  const one = open(["one"]);
  expect(() => one.change({ choice: favorite("a", "two"), saved: true })).toThrow(
    "Agent not found.",
  );
  await one.change({ choice: favorite("a"), saved: true });
  expect(await one.answer()).toEqual({ favorites: [favorite("a")] });
  expect((await open().answer()).favorites).toHaveLength(2);
  await one.change({ choice: favorite("a", "two"), saved: false });
  expect(await open().answer()).toEqual({ favorites: [favorite("a")] });
});

test("leaves an unreadable favorites file untouched", async () => {
  await open().change({ choice: favorite("a"), saved: true });
  const file = chatsStatePlaces(folder).favorites;
  await writeFile(file, "{");
  await expect(open().answer()).rejects.toThrow("isn't valid JSON");
  await expect(open().change({ choice: favorite("b"), saved: true })).rejects.toThrow();
  expect(await readFile(file, "utf8")).toBe("{");
});

test("allows removals when the favorites list is full", async () => {
  const saved = Array.from({ length: ChatsLimits.favorites }, (_, index) => favorite(`${index}`));
  const file = chatsStatePlaces(folder).favorites;
  await writeFile(file, JSON.stringify({ version: 1, favorites: saved }));
  await expect(open().change({ choice: favorite("a"), saved: true })).rejects.toThrow(
    "You can save up to 100 favorites. Remove one first.",
  );
  await open().change({ choice: favorite("0"), saved: false });
  await open().change({ choice: favorite("a"), saved: true });
  expect((await open().answer()).favorites).toHaveLength(ChatsLimits.favorites);
});
